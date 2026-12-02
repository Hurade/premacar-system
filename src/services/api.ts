import { Upload } from 'tus-js-client';
import { supabase } from '@/integrations/supabase/client';
import { sanitizeStorageFileName } from '@/lib/sanitizeStorageFileName';
import { 
  Contact, 
  StatMetric, 
  TeamMember, 
  Appointment, 
  Deal,
  DBConversation,
  DBMessage,
  UIConversation,
  transformDBToUIConversation
} from '../types';
import { MOCK_CONTACTS, MOCK_TEAM, MOCK_APPOINTMENTS, MOCK_DEALS } from '../constants';

// Helper function to get current user ID
const getCurrentUserId = async (): Promise<string> => {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('User not authenticated');
  return user.id;
};

// team_members.id do usuário logado (mesma resolução do useUserRole: por
// user_id, com fallback por email) — usado pra atribuir automaticamente uma
// conversa a quem responde, quando ainda não tem ninguém atribuído.
const getCurrentTeamMemberId = async (): Promise<string | null> => {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: byUserId } = await supabase
    .from('team_members')
    .select('id')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .maybeSingle();
  if (byUserId) return byUserId.id;

  if (!user.email) return null;
  const { data: byEmail } = await supabase
    .from('team_members')
    .select('id')
    .eq('email', user.email)
    .eq('status', 'active')
    .maybeSingle();
  return byEmail?.id ?? null;
};

const RESUMABLE_UPLOAD_THRESHOLD_BYTES = 6 * 1024 * 1024;
const TUS_CHUNK_SIZE_BYTES = 6 * 1024 * 1024;

const uploadChatAttachment = async (filePath: string, file: File): Promise<void> => {
  if (file.size <= RESUMABLE_UPLOAD_THRESHOLD_BYTES) {
    const { error } = await supabase.storage
      .from('chat-attachments')
      .upload(filePath, file, { contentType: file.type || undefined, upsert: false });
    if (error) throw error;
    return;
  }

  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session) throw new Error('Sua sessão expirou. Entre novamente para enviar o arquivo.');

  const supabaseUrl = new URL(import.meta.env.VITE_SUPABASE_URL);
  const projectRef = supabaseUrl.hostname.match(/^([a-z0-9]+)\.supabase\.co$/i)?.[1];
  const endpoint = projectRef
    ? `https://${projectRef}.storage.supabase.co/storage/v1/upload/resumable`
    : `${supabaseUrl.origin}/storage/v1/upload/resumable`;

  await new Promise<void>((resolve, reject) => {
    const upload = new Upload(file, {
      endpoint,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: {
        authorization: `Bearer ${session.access_token}`,
        apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      chunkSize: TUS_CHUNK_SIZE_BYTES,
      metadata: {
        bucketName: 'chat-attachments',
        objectName: filePath,
        contentType: file.type || 'application/octet-stream',
        cacheControl: '3600',
      },
      onError: reject,
      onSuccess: () => resolve(),
    });

    upload.findPreviousUploads()
      .then(previousUploads => {
        if (previousUploads.length > 0) {
          upload.resumeFromPreviousUpload(previousUploads[0]);
        }
        upload.start();
      })
      .catch(reject);
  });
};

// Cache for system stage IDs (Ganho/Perdido) - keyed by user_id for multi-tenant
const systemStagesCacheByUser: Map<string, { ganhoId: string | null; perdidoId: string | null }> = new Map();

// Helper function to get system stage IDs dynamically
const getSystemStageIds = async (): Promise<{ ganhoId: string | null; perdidoId: string | null }> => {
  const userId = await getCurrentUserId();
  
  if (systemStagesCacheByUser.has(userId)) {
    return systemStagesCacheByUser.get(userId)!;
  }
  
  const { data: stages } = await supabase
    .from('pipeline_stages')
    .select('id, title, is_system')
    .eq('is_system', true)
    .eq('is_active', true);
  
  // Etapa "Ganho" foi removida — negócio ganho vira direto "Cliente" (etapa
  // que assumiu is_system=true no lugar dela). ganhoId aqui aponta pra
  // Cliente; nome da variável mantido pra não precisar tocar em todos os
  // call sites (markDealWon, moveDealStage).
  const ganhoStage = stages?.find(s => s.title.toLowerCase() === 'cliente');
  const perdidoStage = stages?.find(s => s.title.toLowerCase() === 'perdido');
  
  const result = {
    ganhoId: ganhoStage?.id || null,
    perdidoId: perdidoStage?.id || null
  };
  
  systemStagesCacheByUser.set(userId, result);
  return result;
};

// Clear cache (call when stages are modified)
export const clearStagesCache = () => {
  systemStagesCacheByUser.clear();
};

/**
 * Registro de Atividades (audit log de ações humanas).
 * Fire-and-forget: nunca lança erro nem bloqueia o fluxo que a chamou
 * (mesmo padrão do logger das edge functions, mas do lado do cliente).
 */
export const logUserAction = async (
  action: string,
  entityType: string,
  entityId?: string | null,
  metadata?: Record<string, unknown>
): Promise<void> => {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    await supabase.from('user_action_logs').insert({
      actor_id: user?.id ?? null,
      action,
      entity_type: entityType,
      entity_id: entityId ?? null,
      metadata: (metadata ?? null) as any,
    });
  } catch (err) {
    console.error('[API] Error logging user action (non-blocking):', err);
  }
};

// Helper functions for dashboard metrics
const formatResponseTime = (ms: number): string => {
  if (!ms || ms === 0) return '0s';
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes}m ${remainingSeconds}s`;
};

const calculateTrend = (today: number, yesterday: number): string => {
  if (yesterday === 0) return today > 0 ? '+100%' : '0%';
  const diff = ((today - yesterday) / yesterday) * 100;
  return `${diff >= 0 ? '+' : ''}${diff.toFixed(0)}%`;
};

const formatCurrency = (value: number): string => {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(value);
};

const getDayName = (date: Date): string => {
  const days = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  return days[date.getDay()];
};

const getDateString = (date: Date): string => {
  return date.toISOString().split('T')[0];
};

export const api = {
  /**
   * Fetch dashboard metrics with real data from Supabase
   * @param days - Number of days to fetch (1 = today, 7 = last 7 days, 30 = last 30 days)
   */
  fetchDashboardMetrics: async (days: number = 1): Promise<StatMetric[]> => {
    const now = new Date();
    now.setHours(23, 59, 59, 999);
    
    // Period start
    const periodStart = new Date();
    periodStart.setDate(periodStart.getDate() - (days - 1));
    periodStart.setHours(0, 0, 0, 0);
    const periodStartStr = periodStart.toISOString();
    
    // Previous period for comparison
    const prevPeriodEnd = new Date(periodStart);
    prevPeriodEnd.setMilliseconds(-1);
    const prevPeriodEndStr = prevPeriodEnd.toISOString();
    
    const prevPeriodStart = new Date(periodStart);
    prevPeriodStart.setDate(prevPeriodStart.getDate() - days);
    const prevPeriodStartStr = prevPeriodStart.toISOString();

    try {
      // Fetch all metrics in parallel
      const [
        messagesPeriodResult,
        messagesPrevResult,
        contactsPeriodResult,
        contactsPrevResult,
        wonDealsPeriodResult,
        wonDealsPrevResult,
        appointmentsPeriodResult,
        appointmentsPrevResult,
        avgResponseResult
      ] = await Promise.all([
        // Atendimentos = conversas únicas com resposta real de cliente no período
        // (from_type 'user' = mensagem do cliente; 'human'/'nina' são quem responde)
        supabase
          .from('messages')
          .select('conversation_id')
          .eq('from_type', 'user')
          .gte('sent_at', periodStartStr),
        // Atendimentos no período anterior
        supabase
          .from('messages')
          .select('conversation_id')
          .eq('from_type', 'user')
          .gte('sent_at', prevPeriodStartStr)
          .lt('sent_at', periodStartStr),
        // New contacts in period
        supabase
          .from('contacts')
          .select('id', { count: 'exact', head: true })
          .gte('created_at', periodStartStr),
        // New contacts in previous period
        supabase
          .from('contacts')
          .select('id', { count: 'exact', head: true })
          .gte('created_at', prevPeriodStartStr)
          .lt('created_at', periodStartStr),
        // Won deals in period
        supabase
          .from('deals')
          .select('id', { count: 'exact', head: true })
          .not('won_at', 'is', null)
          .gte('won_at', periodStartStr),
        // Won deals in previous period
        supabase
          .from('deals')
          .select('id', { count: 'exact', head: true })
          .not('won_at', 'is', null)
          .gte('won_at', prevPeriodStartStr)
          .lt('won_at', periodStartStr),
        // Appointments in period
        supabase
          .from('appointments')
          .select('id', { count: 'exact', head: true })
          .gte('created_at', periodStartStr),
        // Appointments in previous period
        supabase
          .from('appointments')
          .select('id', { count: 'exact', head: true })
          .gte('created_at', prevPeriodStartStr)
          .lt('created_at', periodStartStr),
        // Average response time (for the period)
        supabase
          .from('messages')
          .select('nina_response_time')
          .not('nina_response_time', 'is', null)
          .gt('nina_response_time', 0)
          .gte('sent_at', periodStartStr)
      ]);

      const atendimentosPeriod = new Set(messagesPeriodResult.data?.map(m => m.conversation_id)).size;
      const atendimentosPrev = new Set(messagesPrevResult.data?.map(m => m.conversation_id)).size;
      const contactsPeriod = contactsPeriodResult.count || 0;
      const contactsPrev = contactsPrevResult.count || 0;
      
      // Conversões = deals ganhos + appointments agendados
      const conversionsPeriod = (wonDealsPeriodResult.count || 0) + (appointmentsPeriodResult.count || 0);
      const conversionsPrev = (wonDealsPrevResult.count || 0) + (appointmentsPrevResult.count || 0);
      
      const responseTimes = (avgResponseResult.data?.map(m => m.nina_response_time).filter((v): v is number => v != null)) || [];
      const avgResponseMs = responseTimes.length > 0 
        ? responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length 
        : 0;

      return [
        {
          label: 'Atendimentos',
          value: atendimentosPeriod.toString(),
          trend: calculateTrend(atendimentosPeriod, atendimentosPrev),
          trendUp: atendimentosPeriod >= atendimentosPrev
        },
        {
          label: 'Conversões',
          value: conversionsPeriod.toString(),
          trend: calculateTrend(conversionsPeriod, conversionsPrev),
          trendUp: conversionsPeriod >= conversionsPrev
        },
        {
          label: 'Tempo Médio',
          value: formatResponseTime(avgResponseMs),
          trend: '-',
          trendUp: true
        },
        {
          label: 'Novos Leads',
          value: contactsPeriod.toString(),
          trend: calculateTrend(contactsPeriod, contactsPrev),
          trendUp: contactsPeriod >= contactsPrev
        }
      ];
    } catch (error) {
      console.error('[API] Error fetching dashboard metrics:', error);
      // Return fallback metrics
      return [
        { label: 'Atendimentos', value: '0', trend: '0%', trendUp: true },
        { label: 'Conversões', value: '0', trend: '0%', trendUp: true },
        { label: 'Tempo Médio', value: '0s', trend: '-', trendUp: true },
        { label: 'Novos Leads', value: '0', trend: '0%', trendUp: true }
      ];
    }
  },

  /**
   * Fetch chart data for the specified number of days
   * @param days - Number of days to fetch
   */
  fetchChartData: async (days: number = 7): Promise<any[]> => {
    const periodStart = new Date();
    periodStart.setDate(periodStart.getDate() - (days - 1));
    periodStart.setHours(0, 0, 0, 0);

    try {
      const [messagesResult, dealsResult, appointmentsResult] = await Promise.all([
        supabase
          .from('messages')
          .select('sent_at, conversation_id')
          .eq('from_type', 'user')
          .gte('sent_at', periodStart.toISOString()),
        supabase
          .from('deals')
          .select('won_at')
          .not('won_at', 'is', null)
          .gte('won_at', periodStart.toISOString()),
        supabase
          .from('appointments')
          .select('created_at')
          .gte('created_at', periodStart.toISOString())
      ]);

      // Group messages by day (count distinct conversation_id per day)
      const messagesSetMap = new Map<string, Set<string>>();
      (messagesResult.data || []).forEach(m => {
        const dateStr = getDateString(new Date(m.sent_at));
        if (!messagesSetMap.has(dateStr)) messagesSetMap.set(dateStr, new Set());
        messagesSetMap.get(dateStr)!.add(m.conversation_id);
      });

      // Group conversions by day (deals + appointments)
      const conversionsMap = new Map<string, number>();
      (dealsResult.data || []).forEach(d => {
        if (d.won_at) {
          const dateStr = getDateString(new Date(d.won_at));
          conversionsMap.set(dateStr, (conversionsMap.get(dateStr) || 0) + 1);
        }
      });
      (appointmentsResult.data || []).forEach(a => {
        if (a.created_at) {
          const dateStr = getDateString(new Date(a.created_at));
          conversionsMap.set(dateStr, (conversionsMap.get(dateStr) || 0) + 1);
        }
      });

      // Generate days
      const result = [];
      for (let i = days - 1; i >= 0; i--) {
        const date = new Date();
        date.setDate(date.getDate() - i);
        const dateStr = getDateString(date);
        
        // Format name based on number of days
        let name: string;
        if (days === 1) {
          name = 'Hoje';
        } else if (days <= 7) {
          name = getDayName(date);
        } else {
          name = `${date.getDate()}/${date.getMonth() + 1}`;
        }
        
        result.push({
          name,
          chats: messagesSetMap.get(dateStr)?.size || 0,
          sales: conversionsMap.get(dateStr) || 0
        });
      }

      return result;
    } catch (error) {
      console.error('[API] Error fetching chart data:', error);
      // Return empty data
      const result = [];
      for (let i = days - 1; i >= 0; i--) {
        const date = new Date();
        date.setDate(date.getDate() - i);
        result.push({
          name: days === 1 ? 'Hoje' : (days <= 7 ? getDayName(date) : `${date.getDate()}/${date.getMonth() + 1}`),
          chats: 0,
          sales: 0
        });
      }
      return result;
    }
  },

  /**
   * Fetch contacts from database
   */
  fetchContacts: async (): Promise<Contact[]> => {
    const { data, error } = await supabase
      .from('contacts')
      .select('*')
      .order('last_activity', { ascending: false })
      .limit(100);

    if (error) {
      console.error('[API] Error fetching contacts:', error);
      return []; // Return empty array on error
    }

    if (!data || data.length === 0) {
      return []; // Return empty array if no data
    }

    return data.map(c => ({
      id: c.id,
      name: c.name || c.call_name || c.phone_number,
      phone: c.phone_number,
      email: c.email || '',
      status: 'lead' as const, // Map from tags or client_memory in future
      lastContact: new Date(c.last_activity).toLocaleDateString('pt-BR')
    }));
  },

  /**
   * Contatos Duplicados: busca todos os contatos com os campos mínimos
   * para detecção de duplicados (agrupamento por telefone é feito no cliente).
   */
  fetchContactsBasic: async (): Promise<Array<{ id: string; name: string | null; call_name: string | null; phone_number: string; email: string | null; created_at: string }>> => {
    const { data, error } = await supabase
      .from('contacts')
      .select('id, name, call_name, phone_number, email, created_at')
      .order('created_at', { ascending: true });

    if (error) {
      console.error('[API] Error fetching contacts for duplicate check:', error);
      throw error;
    }
    return data || [];
  },

  /**
   * Mescla o contato duplicado no principal (transação no banco via RPC).
   */
  mergeContacts: async (primaryId: string, duplicateId: string): Promise<void> => {
    const { error } = await supabase.rpc('merge_contacts', {
      p_primary_id: primaryId,
      p_duplicate_id: duplicateId,
    });
    if (error) {
      console.error('[API] Error merging contacts:', error);
      throw error;
    }
    logUserAction('merge_contacts', 'contact', primaryId, { duplicate_id: duplicateId });
  },

  /**
   * Anúncios internos + Histórico de Avisos
   */
  fetchAnnouncements: async () => {
    const { data, error } = await supabase
      .from('announcements')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) {
      console.error('[API] Error fetching announcements:', error);
      throw error;
    }
    return data || [];
  },

  createAnnouncement: async (title: string, body: string): Promise<void> => {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from('announcements')
      .insert({ title, body, created_by: user?.id ?? null })
      .select('id')
      .single();
    if (error) {
      console.error('[API] Error creating announcement:', error);
      throw error;
    }
    logUserAction('create_announcement', 'announcement', data?.id, { title });
  },

  updateAnnouncement: async (id: string, updates: { title?: string; body?: string; is_active?: boolean }): Promise<void> => {
    const { error } = await supabase.from('announcements').update(updates).eq('id', id);
    if (error) {
      console.error('[API] Error updating announcement:', error);
      throw error;
    }
  },

  deleteAnnouncement: async (id: string): Promise<void> => {
    const { error } = await supabase.from('announcements').delete().eq('id', id);
    if (error) {
      console.error('[API] Error deleting announcement:', error);
      throw error;
    }
  },

  fetchUnreadAnnouncementsCount: async (): Promise<number> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return 0;

    const { data: readRows } = await supabase
      .from('announcement_reads')
      .select('announcement_id')
      .eq('user_id', user.id);
    const readIds = new Set((readRows || []).map(r => r.announcement_id));

    const { data: active } = await supabase
      .from('announcements')
      .select('id')
      .eq('is_active', true);

    return (active || []).filter(a => !readIds.has(a.id)).length;
  },

  markAnnouncementRead: async (announcementId: string): Promise<void> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { error } = await supabase
      .from('announcement_reads')
      .upsert({ announcement_id: announcementId, user_id: user.id }, { onConflict: 'announcement_id,user_id' });
    if (error) {
      console.error('[API] Error marking announcement read:', error);
    }
  },

  /**
   * Fetch team members from database
   */
  fetchTeam: async (): Promise<TeamMember[]> => {
    const { data, error } = await supabase
      .from('team_members')
      .select(`
        *,
        team:teams(*),
        function:team_functions(*)
      `)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[API] Error fetching team members:', error);
      return [];
    }

    if (!data || data.length === 0) {
      return [];
    }

    return data.map(m => ({
      id: m.id,
      name: m.name,
      email: m.email,
      role: m.role as 'admin' | 'manager' | 'agent',
      status: m.status as 'active' | 'invited' | 'disabled',
      avatar: m.avatar || `https://ui-avatars.com/api/?name=${m.name.replace(' ', '+')}&background=random`,
      lastActive: m.last_active || undefined,
      team_id: m.team_id,
      function_id: m.function_id,
      weight: m.weight,
      user_id: m.user_id || null,
      team: m.team as any,
      function: m.function as any,
      notification_phone: (m as any).notification_phone || null,
      follow_me_enabled: (m as any).follow_me_enabled ?? true,
      color: (m as any).color || null
    }));
  },

  /**
   * Create team member
   */
  createTeamMember: async (member: {
    name: string;
    email: string;
    role: 'admin' | 'manager' | 'agent';
    team_id?: string;
    function_id?: string;
    weight?: number;
  }): Promise<TeamMember> => {
    const userId = await getCurrentUserId();
    
    const { data, error } = await supabase
      .from('team_members')
      .insert({
        name: member.name,
        email: member.email,
        role: member.role,
        team_id: member.team_id,
        function_id: member.function_id,
        weight: member.weight || 1,
        status: 'invited',
        user_id: null
      })
      .select()
      .single();

    if (error) {
      console.error('[API] Error creating team member:', error);
      throw error;
    }

    return {
      id: data.id,
      name: data.name,
      email: data.email,
      role: data.role as 'admin' | 'manager' | 'agent',
      status: data.status as 'active' | 'invited' | 'disabled',
      avatar: data.avatar || `https://ui-avatars.com/api/?name=${data.name.replace(' ', '+')}&background=random`,
      team_id: data.team_id,
      function_id: data.function_id,
      weight: data.weight
    };
  },

  /**
   * Update team member
   */
  updateTeamMember: async (id: string, updates: Partial<{
    name: string;
    email: string;
    role: 'admin' | 'manager' | 'agent';
    status: 'active' | 'invited' | 'disabled';
    team_id: string | null;
    function_id: string | null;
    weight: number;
    notification_phone: string | null;
    follow_me_enabled: boolean;
    color: string | null;
  }>): Promise<void> => {
    const { error } = await supabase
      .from('team_members')
      .update(updates)
      .eq('id', id);

    if (error) {
      console.error('[API] Error updating team member:', error);
      throw error;
    }
  },

  /**
   * Delete team member
   */
  deleteTeamMember: async (id: string): Promise<void> => {
    const { error } = await supabase
      .from('team_members')
      .delete()
      .eq('id', id);

    if (error) {
      console.error('[API] Error deleting team member:', error);
      throw error;
    }
  },

  /**
   * Fetch teams
   */
  fetchTeams: async () => {
    const { data, error } = await supabase
      .from('teams')
      .select('*')
      .eq('is_active', true)
      .order('name', { ascending: true });

    if (error) {
      console.error('[API] Error fetching teams:', error);
      throw error;
    }

    return data || [];
  },

  /**
   * Create team
   */
  createTeam: async (team: { name: string; description?: string; color?: string }) => {
    const userId = await getCurrentUserId();
    
    const { data, error } = await supabase
      .from('teams')
      .insert({
        name: team.name,
        description: team.description,
        color: team.color || '#3b82f6',
        user_id: null
      })
      .select()
      .single();

    if (error) {
      console.error('[API] Error creating team:', error);
      throw error;
    }

    return data;
  },

  /**
   * Update team
   */
  updateTeam: async (id: string, updates: Partial<{ name: string; description: string; color: string }>) => {
    const { error } = await supabase
      .from('teams')
      .update(updates)
      .eq('id', id);

    if (error) {
      console.error('[API] Error updating team:', error);
      throw error;
    }
  },

  /**
   * Delete team
   */
  deleteTeam: async (id: string) => {
    const { error } = await supabase
      .from('teams')
      .update({ is_active: false })
      .eq('id', id);

    if (error) {
      console.error('[API] Error deleting team:', error);
      throw error;
    }
  },

  /**
   * Fetch team functions
   */
  fetchTeamFunctions: async () => {
    const { data, error } = await supabase
      .from('team_functions')
      .select('*')
      .eq('is_active', true)
      .order('name', { ascending: true });

    if (error) {
      console.error('[API] Error fetching team functions:', error);
      throw error;
    }

    return data || [];
  },

  /**
   * Create team function
   */
  createTeamFunction: async (func: { name: string; description?: string }) => {
    const userId = await getCurrentUserId();
    
    const { data, error } = await supabase
      .from('team_functions')
      .insert({
        name: func.name,
        description: func.description,
        user_id: null
      })
      .select()
      .single();

    if (error) {
      console.error('[API] Error creating team function:', error);
      throw error;
    }

    return data;
  },

  /**
   * Update team function
   */
  updateTeamFunction: async (id: string, updates: Partial<{ name: string; description: string }>) => {
    const { error } = await supabase
      .from('team_functions')
      .update(updates)
      .eq('id', id);

    if (error) {
      console.error('[API] Error updating team function:', error);
      throw error;
    }
  },

  /**
   * Delete team function
   */
  deleteTeamFunction: async (id: string) => {
    const { error } = await supabase
      .from('team_functions')
      .update({ is_active: false })
      .eq('id', id);

    if (error) {
      console.error('[API] Error deleting team function:', error);
      throw error;
    }
  },

  /**
   * Fetch appointments from database
   */
  fetchAppointments: async (): Promise<Appointment[]> => {
    const { data, error } = await supabase
      .from('appointments')
      .select(`
        *,
        contact:contacts(id, name, phone_number)
      `)
      .order('date', { ascending: true })
      .order('time', { ascending: true });

    if (error) {
      console.error('[API] Error fetching appointments:', error);
      return []; // Return empty array on error
    }

    if (!data || data.length === 0) {
      return [];
    }

    return data.map(a => ({
      id: a.id,
      title: a.title,
      date: a.date,
      time: a.time,
      duration: a.duration,
      type: a.type as 'demo' | 'meeting' | 'support' | 'followup',
      description: a.description,
      attendees: a.attendees || [],
      contact_id: a.contact_id,
      contact: a.contact ? {
        id: a.contact.id,
        name: a.contact.name,
        phone_number: a.contact.phone_number
      } : undefined,
      metadata: a.metadata as Appointment['metadata']
    }));
  },

  /**
   * Create new appointment
   */
  createAppointment: async (appointment: {
    title: string;
    description?: string;
    date: string;
    time: string;
    duration?: number;
    type: 'demo' | 'meeting' | 'support' | 'followup';
    attendees?: string[];
    contact_id?: string;
    meeting_url?: string;
  }): Promise<Appointment> => {
    const userId = await getCurrentUserId();
    
    const { data, error } = await supabase
      .from('appointments')
      .insert({
        title: appointment.title,
        description: appointment.description,
        date: appointment.date,
        time: appointment.time,
        duration: appointment.duration || 60,
        type: appointment.type,
        attendees: appointment.attendees || [],
        contact_id: appointment.contact_id,
        meeting_url: appointment.meeting_url,
        status: 'scheduled',
        user_id: userId
      })
      .select()
      .single();

    if (error) {
      console.error('[API] Error creating appointment:', error);
      throw error;
    }

    return {
      id: data.id,
      title: data.title,
      date: data.date,
      time: data.time,
      duration: data.duration,
      type: data.type as 'demo' | 'meeting' | 'support' | 'followup',
      description: data.description,
      attendees: data.attendees || []
    };
  },

  /**
   * Update existing appointment
   */
  updateAppointment: async (id: string, updates: Partial<{
    title: string;
    description: string;
    date: string;
    time: string;
    duration: number;
    type: 'demo' | 'meeting' | 'support' | 'followup';
    attendees: string[];
    meeting_url: string;
    status: string;
    contact_id: string;
  }>): Promise<void> => {
    const { error } = await supabase
      .from('appointments')
      .update(updates)
      .eq('id', id);

    if (error) {
      console.error('[API] Error updating appointment:', error);
      throw error;
    }
  },

  /**
   * Delete appointment
   */
  deleteAppointment: async (id: string): Promise<void> => {
    const { error } = await supabase
      .from('appointments')
      .delete()
      .eq('id', id);

    if (error) {
      console.error('[API] Error deleting appointment:', error);
      throw error;
    }
  },
  
  /**
   * Fetch pipeline/deals with real data
   */
  fetchPipeline: async (): Promise<Deal[]> => {
    // Busca paginada: o PostgREST corta em 1000 linhas por padrão — sem
    // isso, com mais de 1000 deals no banco só os mais recentes voltavam
    // (escondendo deals antigos que já avançaram no funil, e reintroduzindo
    // o fallback de "conversa sem deal" pra quem ficasse de fora do corte).
    //
    // Ordenar só por created_at NÃO BASTA: os 7661 deals do backfill de
    // contatos sem deal (rodados numa única transação) têm o EXATO mesmo
    // created_at, até o microssegundo. Com paginação por OFFSET/LIMIT, o
    // Postgres não garante ordem estável entre linhas empatadas — cada
    // página podia devolver os empates numa ordem relativa diferente,
    // fazendo alguns deals somem (nunca aparecem em nenhuma página) ou
    // dupliquem entre execuções. id como desempate garante ordenação
    // determinística.
    //
    // Colunas explícitas e SEM contacts.client_memory: com ~18 mil deals,
    // `deals.*` + client_memory somavam ~18 MB por carregamento do Pipeline
    // (egress do Supabase). client_memory só é usado no drawer de um deal
    // aberto — buscado sob demanda via fetchContactMemory().
    const PAGE_SIZE = 1000;
    const dealsPageQuery = (from: number) => supabase
      .from('deals')
      .select(`
        id, contact_id, title, company, value, stage, stage_id, priority, tags,
        due_date, owner_id, won_at, lost_at, lost_reason, created_at,
        contact:contacts(name, call_name, phone_number, email),
        owner:team_members(name, avatar)
      `)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    // Estágio inicial (filtro JS abaixo), contagem total (pra saber quantas
    // páginas existem) e a 1ª página de deals — em paralelo em vez de 3
    // buscas em sequência, já que nenhuma depende do resultado da outra.
    const [firstStageResult, countResult, firstPageResult] = await Promise.all([
      supabase.from('pipeline_stages').select('id').eq('is_active', true).order('position', { ascending: true }).limit(1).maybeSingle(),
      supabase.from('deals').select('id', { count: 'exact', head: true }),
      dealsPageQuery(0)
    ]);

    const firstStage = firstStageResult.data;

    if (firstPageResult.error) {
      console.error('[API] Error fetching pipeline:', firstPageResult.error);
      return [];
    }

    const data: any[] = [...(firstPageResult.data || [])];
    const totalCount = countResult.count ?? data.length;

    // Páginas restantes (se houver) buscadas todas em paralelo — antes era
    // 1 round-trip de rede por página, em sequência, o maior contribuinte
    // pro tempo de carregamento do Pipeline com milhares de deals.
    if (totalCount > PAGE_SIZE && data.length === PAGE_SIZE) {
      const remainingFroms: number[] = [];
      for (let from = PAGE_SIZE; from < totalCount; from += PAGE_SIZE) remainingFroms.push(from);

      const remainingPages = await Promise.all(remainingFroms.map(from => dealsPageQuery(from)));
      for (const page of remainingPages) {
        if (page.error) {
          console.error('[API] Error fetching pipeline page:', page.error);
          continue;
        }
        if (page.data) data.push(...page.data);
      }
    }

    // Buscar conversations para cada deal com contact_id (incluindo status ativo e última mensagem)
    const contactIds = data?.filter(d => d.contact_id).map(d => d.contact_id) || [];

    const { data: conversations } = await supabase
      .from('conversations')
      .select('id, contact_id, is_active, status, last_message_at')
      .in('contact_id', contactIds as string[])
      .order('last_message_at', { ascending: false });

    // Map contact_id → most recent conversation (active preferred)
    // "active" = is_active=true OU status nina/human (corrige is_active NULL em registros antigos)
    const convMap = new Map<string, { id: string; isActive: boolean; status: string; lastMessageAt: string | null }>();
    for (const c of (conversations || [])) {
      const existing = convMap.get(c.contact_id);
      const cIsActive = c.is_active === true || c.status === 'nina' || c.status === 'human' || c.status === 'paused';
      const existingIsActive = existing?.isActive ?? false;
      if (!existing || (!existingIsActive && cIsActive)) {
        convMap.set(c.contact_id, { id: c.id, isActive: cIsActive, status: c.status, lastMessageAt: c.last_message_at });
      }
    }

    const dealContactIds = new Set((data || []).map((d: any) => d.contact_id).filter(Boolean));

    const mappedDeals = (data || []).map((d: any) => {
      const conv = convMap.get(d.contact_id);
      return {
        id: d.id,
        title: d.title,
        company: d.company || d.contact?.name || d.contact?.call_name || 'Sem empresa',
        value: Number(d.value) || 0,
        stage: d.stage,
        stageId: d.stage_id,
        ownerAvatar: d.owner?.avatar || 'https://ui-avatars.com/api/?name=NA&background=334155&color=fff',
        ownerId: d.owner_id,
        ownerName: d.owner?.name,
        tags: d.tags || [],
        dueDate: d.due_date,
        priority: (d.priority || 'medium') as 'low' | 'medium' | 'high',
        contactId: d.contact_id,
        contactName: d.contact?.name || d.contact?.call_name,
        contactPhone: d.contact?.phone_number,
        contactEmail: d.contact?.email,
        wonAt: d.won_at,
        lostAt: d.lost_at,
        lostReason: d.lost_reason,
        conversationId: conv?.id || null,
        hasActiveConversation: conv?.isActive === true,
        lastConversationAt: conv?.lastMessageAt || null,
      };
    }).filter(deal => {
      // Ocultar deals auto-criados pelo trigger que nunca foram trabalhados:
      // só aparecem se saíram do primeiro estágio, têm valor, responsável,
      // foram ganhos/perdidos OU têm conversa ativa no momento.
      const inFirstStage = firstStage?.id ? deal.stageId === firstStage.id : false;
      if (!inFirstStage) return true;
      return deal.value > 0 || deal.ownerId || deal.wonAt || deal.lostAt || deal.hasActiveConversation;
    });

    // Deduplicar por contact_id: manter o deal mais avançado no pipeline.
    // O trigger de criação automática pode gerar duplicatas por race condition.
    const dealScore = (d: typeof mappedDeals[0]) =>
      (firstStage?.id && d.stageId !== firstStage.id ? 100 : 0) +
      (d.wonAt ? 75 : 0) +
      (d.value > 0 ? 50 : 0) +
      (d.ownerId ? 25 : 0) +
      (d.hasActiveConversation ? 10 : 0);

    const deduplicatedDeals = new Map<string, typeof mappedDeals[0]>();
    const dealsWithoutContact: typeof mappedDeals = [];
    for (const deal of mappedDeals) {
      if (!deal.contactId) { dealsWithoutContact.push(deal); continue; }
      const existing = deduplicatedDeals.get(deal.contactId);
      if (!existing || dealScore(deal) > dealScore(existing)) {
        deduplicatedDeals.set(deal.contactId, deal);
      }
    }
    const finalDeals = [...deduplicatedDeals.values(), ...dealsWithoutContact];

    // Incluir contatos com conversa ainda intocada (status='nina', ativa) que
    // por algum motivo não têm deal. Não inclui status='human' (já foi
    // assumida/transferida — deixou de ser "novo lead") nem conversas
    // inativas (finalizadas ou histórico importado) — mesmo critério do
    // trigger sync_deal_stage_on_conversation_lifecycle.
    const { data: activeConvsOrphan, error: orphanError } = await supabase
      .from('conversations')
      .select('id, contact_id, status, window_status, last_message_at, contact:contacts(id, name, call_name, phone_number, email)')
      .eq('status', 'nina')
      .eq('is_active', true);

    if (orphanError) console.error('[Pipeline] Error fetching orphan conversations:', orphanError);

    // Deduplicar orphans por contact_id (um contato pode ter várias conversas abertas)
    const seenOrphanContacts = new Set<string>();
    const orphanConvs = (activeConvsOrphan || []).filter(c => {
      if (!c.contact_id || dealContactIds.has(c.contact_id)) return false;
      if (seenOrphanContacts.has(c.contact_id)) return false;
      seenOrphanContacts.add(c.contact_id);
      return true;
    });

    if (orphanConvs.length > 0) {
      // firstStage já foi buscado no início da função — reaproveita em vez
      // de repetir a mesma query de novo aqui.
      for (const conv of orphanConvs) {
        const contact = conv.contact as any;
        finalDeals.push({
          id: `__conv_${conv.id}`,
          title: contact?.name || contact?.call_name || 'Lead em atendimento',
          company: contact?.name || contact?.call_name || 'Sem empresa',
          value: 0,
          stage: 'new',
          stageId: firstStage?.id,
          ownerAvatar: 'https://ui-avatars.com/api/?name=NA&background=334155&color=fff',
          ownerId: undefined,
          ownerName: undefined,
          tags: [],
          dueDate: undefined,
          priority: 'medium' as const,
          contactId: conv.contact_id,
          contactName: contact?.name || contact?.call_name,
          contactPhone: contact?.phone_number,
          contactEmail: contact?.email,
          wonAt: undefined,
          lostAt: undefined,
          lostReason: undefined,
          conversationId: conv.id,
          hasActiveConversation: true,
          lastConversationAt: conv.last_message_at || null,
        });
      }
    }

    return finalDeals;
  },

  /**
   * client_memory de um único contato — usado pelo drawer do Pipeline ao
   * abrir um deal (não vem mais na listagem, ver fetchPipeline).
   */
  fetchContactMemory: async (contactId: string): Promise<Deal['clientMemory'] | null> => {
    const { data, error } = await supabase
      .from('contacts')
      .select('client_memory')
      .eq('id', contactId)
      .maybeSingle();
    if (error) {
      console.error('[API] Error fetching contact memory:', error);
      return null;
    }
    return (data?.client_memory as unknown as Deal['clientMemory']) || null;
  },

  // Pipeline Stages CRUD
  fetchPipelineStages: async (): Promise<any[]> => {
    const userId = await getCurrentUserId();
    
    const { data, error } = await supabase
      .from('pipeline_stages')
      .select('*')
      .eq('is_active', true)
      .order('position', { ascending: true });

    if (error) {
      console.error('Error fetching pipeline stages:', error);
      throw error;
    }

    return data.map(stage => ({
      id: stage.id,
      title: stage.title,
      color: stage.color,
      position: stage.position,
      isSystem: stage.is_system,
      isActive: stage.is_active,
      isAiManaged: stage.is_ai_managed || false,
      aiTriggerCriteria: stage.ai_trigger_criteria
    }));
  },

  createPipelineStage: async (stage: { title: string; color: string; isAiManaged?: boolean; aiTriggerCriteria?: string }): Promise<any> => {
    const userId = await getCurrentUserId();
    
    // Get the highest position for all active stages
    const { data: stages } = await supabase
      .from('pipeline_stages')
      .select('position')
      .eq('is_active', true)
      .order('position', { ascending: false })
      .limit(1);

    const nextPosition = stages && stages.length > 0 ? stages[0].position + 1 : 0;

    const { data, error } = await supabase
      .from('pipeline_stages')
      .insert({
        title: stage.title,
        color: stage.color,
        position: nextPosition,
        is_system: false,
        is_active: true,
        is_ai_managed: stage.isAiManaged || false,
        ai_trigger_criteria: stage.aiTriggerCriteria || null,
        user_id: null
      })
      .select()
      .single();

    if (error) {
      console.error('Error creating pipeline stage:', error);
      throw error;
    }

    // Clear cache since stages changed
    clearStagesCache();

    return {
      id: data.id,
      title: data.title,
      color: data.color,
      position: data.position,
      isSystem: data.is_system,
      isActive: data.is_active,
      isAiManaged: data.is_ai_managed || false,
      aiTriggerCriteria: data.ai_trigger_criteria
    };
  },

  updatePipelineStage: async (id: string, updates: any): Promise<void> => {
    const dbUpdates: any = {};
    
    if (updates.title !== undefined) dbUpdates.title = updates.title;
    if (updates.color !== undefined) dbUpdates.color = updates.color;
    if (updates.position !== undefined) dbUpdates.position = updates.position;
    if (updates.isActive !== undefined) dbUpdates.is_active = updates.isActive;
    if (updates.isAiManaged !== undefined) dbUpdates.is_ai_managed = updates.isAiManaged;
    if (updates.aiTriggerCriteria !== undefined) dbUpdates.ai_trigger_criteria = updates.aiTriggerCriteria;

    const { error } = await supabase
      .from('pipeline_stages')
      .update(dbUpdates)
      .eq('id', id);

    if (error) {
      console.error('Error updating pipeline stage:', error);
      throw error;
    }
    
    // Clear cache since stages changed
    clearStagesCache();
  },

  deletePipelineStage: async (id: string, moveToStageId?: string): Promise<void> => {
    // If moveToStageId is provided, move all deals to that stage first
    if (moveToStageId) {
      const { error: moveError } = await supabase
        .from('deals')
        .update({ stage_id: moveToStageId })
        .eq('stage_id', id);

      if (moveError) {
        console.error('Error moving deals:', moveError);
        throw moveError;
      }
    }

    // Delete the stage
    const { error } = await supabase
      .from('pipeline_stages')
      .delete()
      .eq('id', id);

    if (error) {
      console.error('Error deleting pipeline stage:', error);
      throw error;
    }
    
    // Clear cache since stages changed
    clearStagesCache();
  },

  reorderPipelineStages: async (stageIds: string[]): Promise<void> => {
    // Update position for each stage
    const updates = stageIds.map((id, index) => 
      supabase
        .from('pipeline_stages')
        .update({ position: index })
        .eq('id', id)
    );

    const results = await Promise.all(updates);
    
    const errors = results.filter(r => r.error);
    if (errors.length > 0) {
      console.error('Error reordering stages:', errors);
      throw errors[0].error;
    }
  },

  /**
   * Create a new deal
   */
  createDeal: async (deal: {
    contact_id: string;
    title: string;
    company?: string;
    value?: number;
    stage?: string;
    stage_id?: string;
    priority?: string;
    tags?: string[];
    due_date?: string;
    owner_id?: string;
    notes?: string;
  }): Promise<Deal> => {
    const userId = await getCurrentUserId();
    
    // Remove undefined stage_id to let DB use default
    const dealData: any = { ...deal, user_id: userId };
    if (!dealData.stage_id) {
      delete dealData.stage_id;
    }
    
    const { data, error } = await supabase
      .from('deals')
      .insert([dealData])
      .select()
      .single();

    if (error) {
      console.error('[API] Error creating deal:', error);
      throw error;
    }

    return {
      id: data.id,
      title: data.title,
      company: data.company || 'Sem empresa',
      value: Number(data.value) || 0,
      stage: data.stage || '',
      stageId: data.stage_id,
      ownerAvatar: 'https://ui-avatars.com/api/?name=NA&background=334155&color=fff',
      tags: data.tags || [],
      dueDate: data.due_date || undefined,
      priority: data.priority as 'low' | 'medium' | 'high',
    };
  },

  /**
   * Update a deal
   */
  updateDeal: async (id: string, updates: Partial<{
    title: string;
    company: string;
    value: number;
    stage: string;
    priority: string;
    tags: string[];
    due_date: string;
    owner_id: string;
    notes: string;
    lost_reason: string;
  }>): Promise<void> => {
    const { error } = await supabase
      .from('deals')
      .update(updates)
      .eq('id', id);

    if (error) {
      console.error('[API] Error updating deal:', error);
      throw error;
    }
  },

  /**
   * Delete a deal
   */
  deleteDeal: async (id: string): Promise<void> => {
    const { error } = await supabase
      .from('deals')
      .delete()
      .eq('id', id);

    if (error) {
      console.error('[API] Error deleting deal:', error);
      throw error;
    }
  },

  /**
   * Move deal to a new stage
   * Bug corrigido: antes só LIMPAVA won_at/lost_at ao sair de Ganho(Cliente)/
   * Perdido, nunca GRAVAVA ao entrar — então arrastar um card no Kanban pra
   * "Cliente" nunca registrava data de fechamento (só o botão "Marcar como
   * Ganho" fazia isso, raramente usado). Resultado: todo deal em "Cliente"
   * no banco tinha won_at nulo, impossibilitando medir ciclo de venda/
   * conversão por período.
   */
  moveDealStage: async (id: string, newStageId: string): Promise<void> => {
    const { ganhoId, perdidoId } = await getSystemStageIds();

    const { data: currentDeal } = await supabase
      .from('deals')
      .select('contact_id, stage_id')
      .eq('id', id)
      .maybeSingle();

    // Build update object - clear won_at/lost_at if moving away from those stages
    const updates: Record<string, any> = { stage_id: newStageId };

    if (newStageId === ganhoId) {
      updates.stage = 'won';
      updates.won_at = new Date().toISOString();
      updates.lost_at = null;
      updates.lost_reason = null;
    } else if (newStageId === perdidoId) {
      updates.stage = 'lost';
      updates.lost_at = new Date().toISOString();
      updates.won_at = null;
    } else {
      updates.won_at = null;
      updates.lost_at = null;
      updates.lost_reason = null;
      updates.stage = 'in_progress';
    }

    const { error } = await supabase
      .from('deals')
      .update(updates)
      .eq('id', id);

    if (error) {
      console.error('[API] Error moving deal stage:', error);
      throw error;
    }

    // Dispara o motor de automação (gatilho 'stage_changed') sem bloquear a UI
    if (currentDeal?.stage_id !== newStageId) {
      supabase.functions.invoke('automation-executor', {
        body: {
          event_type: 'stage_changed',
          deal_id: id,
          contact_id: currentDeal?.contact_id,
          from_stage_id: currentDeal?.stage_id,
          to_stage_id: newStageId,
        },
      }).catch((err) => console.error('[API] Error triggering automation-executor:', err));
    }
  },

  /**
   * Mark deal as won
   */
  markDealWon: async (dealId: string): Promise<void> => {
    const { ganhoId } = await getSystemStageIds();
    
    if (!ganhoId) {
      console.error('[API] Ganho stage not found');
      throw new Error('Stage "Ganho" not found in pipeline');
    }
    
    const { error } = await supabase
      .from('deals')
      .update({ 
        stage: 'won',
        stage_id: ganhoId,
        won_at: new Date().toISOString()
      })
      .eq('id', dealId);
      
    if (error) {
      console.error('[API] Error marking deal as won:', error);
      throw error;
    }

    logUserAction('deal_won', 'deal', dealId);
  },

  /**
   * Mark deal as lost with reason
   */
  markDealLost: async (dealId: string, reason: string): Promise<void> => {
    const { perdidoId } = await getSystemStageIds();
    
    if (!perdidoId) {
      console.error('[API] Perdido stage not found');
      throw new Error('Stage "Perdido" not found in pipeline');
    }
    
    const { error } = await supabase
      .from('deals')
      .update({ 
        stage: 'lost',
        stage_id: perdidoId,
        lost_at: new Date().toISOString(),
        lost_reason: reason
      })
      .eq('id', dealId);
      
    if (error) {
      console.error('[API] Error marking deal as lost:', error);
      throw error;
    }

    logUserAction('deal_lost', 'deal', dealId, { reason });
  },

  /**
   * Update deal owner
   */
  updateDealOwner: async (dealId: string, ownerId: string): Promise<void> => {
    const { error } = await supabase
      .from('deals')
      .update({ owner_id: ownerId })
      .eq('id', dealId);
      
    if (error) {
      console.error('[API] Error updating deal owner:', error);
      throw error;
    }
  },

  /**
   * Fetch activities for a deal
   */
  fetchDealActivities: async (dealId: string): Promise<any[]> => {
    const { data, error } = await supabase
      .from('deal_activities')
      .select(`
        *,
        created_by_member:team_members!deal_activities_created_by_fkey(name)
      `)
      .eq('deal_id', dealId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[API] Error fetching deal activities:', error);
      throw error;
    }
    
    return data || [];
  },

  /**
   * Create a new deal activity
   */
  createDealActivity: async (activity: {
    dealId: string;
    type: 'note' | 'call' | 'email' | 'meeting' | 'task';
    title: string;
    description?: string;
    scheduledAt?: string;
    createdBy?: string;
  }): Promise<any> => {
    const { data, error } = await supabase
      .from('deal_activities')
      .insert({
        deal_id: activity.dealId,
        type: activity.type,
        title: activity.title,
        description: activity.description,
        scheduled_at: activity.scheduledAt,
        created_by: activity.createdBy,
      })
      .select()
      .single();

    if (error) {
      console.error('[API] Error creating deal activity:', error);
      throw error;
    }
    
    return data;
  },

  /**
   * Update a deal activity
   */
  updateDealActivity: async (id: string, updates: {
    title?: string;
    description?: string;
    scheduledAt?: string;
    isCompleted?: boolean;
  }): Promise<void> => {
    const dbUpdates: any = {};
    if (updates.title !== undefined) dbUpdates.title = updates.title;
    if (updates.description !== undefined) dbUpdates.description = updates.description;
    if (updates.scheduledAt !== undefined) dbUpdates.scheduled_at = updates.scheduledAt;
    if (updates.isCompleted !== undefined) {
      dbUpdates.is_completed = updates.isCompleted;
      dbUpdates.completed_at = updates.isCompleted ? new Date().toISOString() : null;
    }

    const { error } = await supabase
      .from('deal_activities')
      .update(dbUpdates)
      .eq('id', id);

    if (error) {
      console.error('[API] Error updating deal activity:', error);
      throw error;
    }
  },

  /**
   * Delete a deal activity
   */
  deleteDealActivity: async (id: string): Promise<void> => {
    const { error } = await supabase
      .from('deal_activities')
      .delete()
      .eq('id', id);

    if (error) {
      console.error('[API] Error deleting deal activity:', error);
      throw error;
    }
  },

  /**
   * Fetch conversations with messages from database
   */
  fetchConversations: async (): Promise<UIConversation[]> => {
    console.log('[API] Fetching conversations from Supabase...');
    const conversationPageSize = 500;
    const normalConversations: DBConversation[] = [];

    for (let offset = 0; ; offset += conversationPageSize) {
      const { data, error } = await supabase
        .from('conversations')
        .select(`*, contact:contacts(*), connection:whatsapp_connections(id, name, api_type)`)
        .eq('is_active', true)
        .is('dispatch_sent_at', null)
        .order('last_message_at', { ascending: false })
        .range(offset, offset + conversationPageSize - 1);

      if (error) {
        console.error('[API] Error fetching normal conversations:', error);
        throw error;
      }

      normalConversations.push(...((data || []) as unknown as DBConversation[]));
      if ((data || []).length < conversationPageSize) break;
    }

    // Buscar apenas conversas de disparo ativas que tiveram interação.
    const { data: interactedIds, error: interactedError } = await supabase
      .rpc('fetch_interacted_dispatch_conversation_ids');

    if (interactedError) {
      console.error('[API] Error fetching interacted dispatch conversations:', interactedError);
      throw interactedError;
    }

    // Buscar conversas de disparo que tiveram interação
    const dispatchConversations: DBConversation[] = [];
    if ((interactedIds || []).length > 0) {
      for (let offset = 0; ; offset += conversationPageSize) {
        const { data, error } = await supabase
          .from('conversations')
          .select(`*, contact:contacts(*), connection:whatsapp_connections(id, name, api_type)`)
          .eq('is_active', true)
          .not('dispatch_sent_at', 'is', null)
          .in('id', interactedIds)
          .order('last_message_at', { ascending: false })
          .range(offset, offset + conversationPageSize - 1);

        if (error) {
          console.error('[API] Error fetching dispatch conversations:', error);
          throw error;
        }

        dispatchConversations.push(...((data || []) as unknown as DBConversation[]));
        if ((data || []).length < conversationPageSize) break;
      }
    }

    // Combinar e ordenar por last_message_at
    const allConversations = [...(normalConversations || []), ...dispatchConversations];
    allConversations.sort((a, b) => 
      new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime()
    );

    // Remover duplicatas (pela união)
    const seen = new Set<string>();
    const conversations = allConversations.filter(c => {
      if (seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    });

    if (conversations.length === 0) {
      console.log('[API] No conversations found');
      return [];
    }

    console.log(`[API] Found ${(normalConversations || []).length} normal + ${dispatchConversations.length} dispatch conversations = ${conversations.length} total`);

    const filteredConversations = conversations;

    // Keep each RPC response below PostgREST's row cap. A single response
    // containing 100 messages for every conversation was silently truncated,
    // leaving later conversations with no visible history.
    const messageBatchSize = 5;
    const conversationBatches: string[][] = [];
    for (let index = 0; index < filteredConversations.length; index += messageBatchSize) {
      conversationBatches.push(
        filteredConversations.slice(index, index + messageBatchSize).map(conv => conv.id)
      );
    }

    const messageResults: Awaited<ReturnType<typeof supabase.rpc>>[] = [];
    const rpcConcurrency = 5;
    for (let index = 0; index < conversationBatches.length; index += rpcConcurrency) {
      const batch = conversationBatches.slice(index, index + rpcConcurrency);
      const results = await Promise.all(batch.map(p_conversation_ids =>
        supabase.rpc('fetch_recent_chat_messages', { p_conversation_ids })
      ));
      messageResults.push(...results);
    }

    const messages: DBMessage[] = [];
    for (const result of messageResults) {
      if (result.error) {
        console.error('[API] Error fetching recent conversation messages:', result.error);
        throw result.error;
      }
      messages.push(...((result.data || []) as unknown as DBMessage[]));
    }

    const messagesByConversation = new Map<string, DBMessage[]>();
    for (const message of messages) {
      const conversationMessages = messagesByConversation.get(message.conversation_id) || [];
      conversationMessages.push(message);
      messagesByConversation.set(message.conversation_id, conversationMessages);
    }

    const conversationsWithMessages: UIConversation[] = filteredConversations.map(conv =>
      transformDBToUIConversation(
        conv as unknown as DBConversation,
        (messagesByConversation.get(conv.id) || []).slice().reverse()
      )
    );

    return conversationsWithMessages;
  },

  /**
   * Send a message (insert into send_queue for human messages)
   * Returns the ID of the created message
   */
  sendMessage: async (conversationId: string, content: string, replyToId?: string | null): Promise<string> => {
    console.log(`[API] Sending message to conversation ${conversationId}`);

    // Get conversation to find contact_id
    const { data: conversation, error: convError } = await supabase
      .from('conversations')
      .select('contact_id, connection_id')
      .eq('id', conversationId)
      .single();

    if (convError || !conversation) {
      console.error('[API] Error getting conversation:', convError);
      throw new Error('Conversation not found');
    }

    // First create the message record with status 'processing'
    const { data: msgData, error: msgError } = await supabase
      .from('messages')
      .insert({
        conversation_id: conversationId,
        content: content,
        type: 'text',
        from_type: 'human',
        status: 'processing',
        sent_at: new Date().toISOString(),
        reply_to_id: replyToId ?? null
      })
      .select('id')
      .single();

    if (msgError || !msgData) {
      console.error('[API] Error creating message record:', msgError);
      throw new Error('Failed to create message record');
    }

    console.log('[API] Message created with ID:', msgData.id);

    // Then queue message for sending WITH message_id reference
    const { error: sendError } = await supabase
      .from('send_queue')
      .insert({
        conversation_id: conversationId,
        contact_id: conversation.contact_id,
        connection_id: conversation.connection_id ?? null,
        content: content,
        from_type: 'human',
        message_type: 'text',
        priority: 2, // Higher priority for human messages
        message_id: msgData.id  // Reference to the pre-created message
      });

    if (sendError) {
      console.error('[API] Error queuing message:', sendError);
      throw sendError;
    }

    console.log('[API] Message queued for sending');

    // Só agora, quando o humano REALMENTE mandou uma mensagem, a conversa
    // passa a ser 'human' de fato — abrir a tela (ex: modal de Proposta/
    // Apresentação) não deve travar a conversa fora do alcance da IA antes
    // de alguém efetivamente escrever algo.
    const { data: convBeforeSend } = await supabase
      .from('conversations')
      .select('status')
      .eq('id', conversationId)
      .maybeSingle();
    const wasAlreadyHuman = convBeforeSend?.status === 'human';

    if (!wasAlreadyHuman) {
      await supabase.from('conversations').update({ status: 'human' }).eq('id', conversationId);
    }

    // Quem manda a primeira mensagem humana de verdade vira o responsável —
    // inclusive substituindo um dono padrão do sorteio round-robin (que só
    // reflete quem "receberia" o lead, não quem de fato está atendendo). Só
    // não mexe se a conversa JÁ estava em modo humano (não rouba de quem já
    // assumiu de propósito).
    if (!wasAlreadyHuman) {
      try {
        const teamMemberId = await getCurrentTeamMemberId();
        if (teamMemberId) {
          await supabase.from('conversations').update({ assigned_user_id: teamMemberId }).eq('id', conversationId);
        }
      } catch (err) {
        console.error('[API] Error auto-assigning conversation (non-blocking):', err);
      }
    }

    // Trigger whatsapp-sender to process the queue immediately
    try {
      console.log('[API] Triggering whatsapp-sender...');
      const { error: triggerError } = await supabase.functions.invoke('whatsapp-sender');
      
      if (triggerError) {
        console.error('[API] Error triggering whatsapp-sender:', triggerError);
        // Don't throw - message is in queue and will be processed eventually
      } else {
        console.log('[API] whatsapp-sender triggered successfully');
      }
    } catch (err) {
      console.error('[API] Failed to trigger whatsapp-sender:', err);
      // Don't throw - message is in queue
    }

    return msgData.id;
  },

  /**
   * Envia um anexo (imagem ou documento) pelo chat. Sobe o arquivo pro bucket
   * público "chat-attachments" e cria a mensagem já como type 'image'/
   * 'document' + media_url (mesmo padrão do sendAudioMessage) — antes disso,
   * uploadAndSendAttachment mandava um sendMessage de texto comum com
   * "📎 nome\nURL", que chegava pro cliente como texto puro (não como mídia
   * de verdade) e aparecia na central como link em vez de preview de imagem.
   * whatsapp-sender não tem case pra 'video' — por ora mandamos vídeo como
   * 'document' (chega como arquivo anexado, não como player inline, mas pelo
   * menos chega de verdade em vez de cair no default de texto).
   */
  sendMediaMessage: async (conversationId: string, file: File): Promise<string> => {
    console.log(`[API] Sending media attachment to conversation ${conversationId}`);

    const { data: conversation, error: convError } = await supabase
      .from('conversations')
      .select('contact_id, connection_id')
      .eq('id', conversationId)
      .single();

    if (convError || !conversation) {
      console.error('[API] Error getting conversation:', convError);
      throw new Error('Conversation not found');
    }

    // Vídeo caía no balde de 'document' (só existia a distinção image/
    // document aqui) — whatsapp-sender manda 'document' como anexo genérico
    // pro WhatsApp, sem preview de vídeo nenhum, e pior: Marco relatou erro
    // tentando mandar vídeo pela API oficial, provavelmente o limite de
    // tamanho de documento (100MB) ou de vídeo (16MB) da Meta sendo batido
    // do jeito errado por estar classificado como o tipo errado.
    const messageType: 'image' | 'document' | 'video' = file.type.startsWith('image/')
      ? 'image'
      : file.type.startsWith('video/')
        ? 'video'
        : 'document';
    const filePath = `${conversationId}/${Date.now()}-${sanitizeStorageFileName(file.name)}`;

    try {
      await uploadChatAttachment(filePath, file);
    } catch (uploadError) {
      console.error('[API] Error uploading attachment:', uploadError);
      throw uploadError;
    }

    const { data: urlData } = supabase.storage.from('chat-attachments').getPublicUrl(filePath);
    const publicUrl = urlData.publicUrl;
    // Documento usa content como fileName (é o que whatsapp-sender manda pro
    // WhatsApp); imagem/vídeo usam content como legenda, que aqui não existe ainda.
    const content = messageType === 'document' ? file.name : '';

    const { data: msgData, error: msgError } = await supabase
      .from('messages')
      .insert({
        conversation_id: conversationId,
        content,
        type: messageType,
        from_type: 'human',
        status: 'processing',
        media_url: publicUrl,
        media_type: messageType,
        sent_at: new Date().toISOString(),
      })
      .select('id')
      .single();

    if (msgError || !msgData) {
      console.error('[API] Error creating media message record:', msgError);
      throw new Error('Failed to create message record');
    }

    const { error: sendError } = await supabase
      .from('send_queue')
      .insert({
        conversation_id: conversationId,
        contact_id: conversation.contact_id,
        connection_id: conversation.connection_id ?? null,
        content,
        from_type: 'human',
        message_type: messageType,
        media_url: publicUrl,
        priority: 2,
        message_id: msgData.id,
      });

    if (sendError) {
      console.error('[API] Error queuing media message:', sendError);
      throw sendError;
    }

    const { data: convBeforeMedia } = await supabase
      .from('conversations')
      .select('status')
      .eq('id', conversationId)
      .maybeSingle();
    const wasAlreadyHumanMedia = convBeforeMedia?.status === 'human';

    if (!wasAlreadyHumanMedia) {
      await supabase.from('conversations').update({ status: 'human' }).eq('id', conversationId);

      try {
        const teamMemberId = await getCurrentTeamMemberId();
        if (teamMemberId) {
          await supabase.from('conversations').update({ assigned_user_id: teamMemberId }).eq('id', conversationId);
        }
      } catch (err) {
        console.error('[API] Error auto-assigning conversation (non-blocking):', err);
      }
    }

    try {
      const { error: triggerError } = await supabase.functions.invoke('whatsapp-sender');
      if (triggerError) console.error('[API] Error triggering whatsapp-sender:', triggerError);
    } catch (err) {
      console.error('[API] Failed to trigger whatsapp-sender:', err);
    }

    return msgData.id;
  },

  /**
   * Envia uma mensagem de áudio (gravada no navegador) pelo chat.
   * Sobe o arquivo pro bucket público "chat-audio" e reaproveita o mesmo
   * fluxo do sendMessage (mensagem pré-criada + send_queue + trigger do
   * whatsapp-sender, que já sabe mandar mediatype 'audio' pra Evolution/Meta).
   */
  sendAudioMessage: async (conversationId: string, audioBlob: Blob, durationSeconds?: number): Promise<string> => {
    console.log(`[API] Sending audio message to conversation ${conversationId}`);

    const { data: conversation, error: convError } = await supabase
      .from('conversations')
      .select('contact_id, connection_id')
      .eq('id', conversationId)
      .single();

    if (convError || !conversation) {
      console.error('[API] Error getting conversation:', convError);
      throw new Error('Conversation not found');
    }

    const contentType = audioBlob.type || 'audio/webm';
    const ext = contentType.includes('ogg') ? 'ogg' : contentType.includes('mp4') || contentType.includes('m4a') ? 'm4a' : 'webm';
    const filePath = `${conversationId}/${Date.now()}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from('chat-audio')
      .upload(filePath, audioBlob, { contentType, upsert: false });

    if (uploadError) {
      console.error('[API] Error uploading audio:', uploadError);
      throw uploadError;
    }

    const { data: urlData } = supabase.storage.from('chat-audio').getPublicUrl(filePath);
    const publicUrl = urlData.publicUrl;

    const { data: msgData, error: msgError } = await supabase
      .from('messages')
      .insert({
        conversation_id: conversationId,
        content: '',
        type: 'audio',
        from_type: 'human',
        status: 'processing',
        media_url: publicUrl,
        media_type: 'audio',
        sent_at: new Date().toISOString(),
        metadata: durationSeconds ? { duration_seconds: durationSeconds } : {},
      })
      .select('id')
      .single();

    if (msgError || !msgData) {
      console.error('[API] Error creating audio message record:', msgError);
      throw new Error('Failed to create message record');
    }

    const { error: sendError } = await supabase
      .from('send_queue')
      .insert({
        conversation_id: conversationId,
        contact_id: conversation.contact_id,
        connection_id: conversation.connection_id ?? null,
        content: '',
        from_type: 'human',
        message_type: 'audio',
        media_url: publicUrl,
        priority: 2,
        message_id: msgData.id,
      });

    if (sendError) {
      console.error('[API] Error queuing audio message:', sendError);
      throw sendError;
    }

    // Mesma regra de qualquer envio humano: a conversa passa a ser 'human',
    // e quem manda a primeira mensagem humana de verdade vira o
    // responsável — substituindo até um dono padrão do sorteio
    // round-robin, mas só se a conversa ainda não estava em modo humano.
    const { data: convBeforeAudio } = await supabase
      .from('conversations')
      .select('status')
      .eq('id', conversationId)
      .maybeSingle();
    const wasAlreadyHumanAudio = convBeforeAudio?.status === 'human';

    if (!wasAlreadyHumanAudio) {
      await supabase.from('conversations').update({ status: 'human' }).eq('id', conversationId);

      try {
        const teamMemberId = await getCurrentTeamMemberId();
        if (teamMemberId) {
          await supabase.from('conversations').update({ assigned_user_id: teamMemberId }).eq('id', conversationId);
        }
      } catch (err) {
        console.error('[API] Error auto-assigning conversation (non-blocking):', err);
      }
    }

    try {
      const { error: triggerError } = await supabase.functions.invoke('whatsapp-sender');
      if (triggerError) console.error('[API] Error triggering whatsapp-sender:', triggerError);
    } catch (err) {
      console.error('[API] Failed to trigger whatsapp-sender:', err);
    }

    return msgData.id;
  },

  /**
   * Apaga uma mensagem — sempre remove do nosso sistema; se for uma
   * mensagem nossa numa conversa Evolution com whatsapp_message_id,
   * tenta (best-effort) apagar também do lado do cliente.
   */
  deleteMessage: async (messageId: string): Promise<{ deletedOnWhatsapp: boolean }> => {
    const { data, error } = await supabase.functions.invoke('delete-message', {
      body: { message_id: messageId },
    });

    if (error) {
      console.error('[API] Error deleting message:', error);
      throw error;
    }

    return { deletedOnWhatsapp: !!data?.deletedOnWhatsapp };
  },

  /**
   * Update conversation status (nina/human/paused)
   */
  updateConversationStatus: async (
    conversationId: string, 
    status: 'nina' | 'human' | 'paused'
  ): Promise<void> => {
    const { error } = await supabase
      .from('conversations')
      .update({ status })
      .eq('id', conversationId);

    if (error) {
      console.error('[API] Error updating conversation status:', error);
      throw error;
    }

    console.log(`[API] Conversation ${conversationId} status updated to ${status}`);
  },

  /**
   * Mark all unread messages in a conversation as read
   */
  markMessagesAsRead: async (conversationId: string): Promise<void> => {
    const { error } = await supabase
      .from('messages')
      .update({ 
        status: 'read',
        read_at: new Date().toISOString()
      })
      .eq('conversation_id', conversationId)
      .eq('from_type', 'user')
      .in('status', ['sent', 'delivered']);

    if (error) {
      console.error('[API] Error marking messages as read:', error);
      throw error;
    }

    console.log(`[API] Messages marked as read for conversation ${conversationId}`);
  },

  /**
   * Assign conversation to a team member and sync with deal
   */
  assignConversation: async (conversationId: string, userId: string | null, contactId: string): Promise<void> => {
    // Update conversation
    const { error: convError } = await supabase
      .from('conversations')
      .update({ assigned_user_id: userId })
      .eq('id', conversationId);

    if (convError) {
      console.error('[API] Error assigning conversation:', convError);
      throw convError;
    }

    // Update deal(s) with same contact_id
    const { error: dealError } = await supabase
      .from('deals')
      .update({ owner_id: userId })
      .eq('contact_id', contactId);

    if (dealError) {
      console.error('[API] Error updating deal owner:', dealError);
      throw dealError;
    }

    console.log(`[API] Conversation ${conversationId} and deals assigned to user ${userId}`);
    logUserAction('assign_conversation', 'conversation', conversationId, { user_id: userId });
  },

  /**
   * Assign conversation to a queue (categorização/roteamento, não
   * substitui assigned_user_id nem o round-robin individual)
   */
  assignQueue: async (conversationId: string, queueId: string | null): Promise<void> => {
    const { error } = await supabase
      .from('conversations')
      .update({ queue_id: queueId })
      .eq('id', conversationId);

    if (error) {
      console.error('[API] Error assigning queue:', error);
      throw error;
    }

    logUserAction('assign_queue', 'conversation', conversationId, { queue_id: queueId });
  },

  // Transfere uma conversa para outra conexão WhatsApp (ex: janela de 24h
  // da Meta expirou, continuar pela Evolution sem perder o histórico).
  transferConnection: async (
    conversationId: string,
    newConnectionId: string,
    newApiType: 'evolution' | 'meta_official',
    previousConnectionId: string | null
  ): Promise<void> => {
    const { error } = await supabase
      .from('conversations')
      .update({
        connection_id: newConnectionId,
        api_source: newApiType === 'meta_official' ? 'meta' : 'evolution',
      })
      .eq('id', conversationId);

    if (error) {
      console.error('[API] Error transferring connection:', error);
      throw error;
    }

    logUserAction('transfer_connection', 'conversation', conversationId, {
      from_connection_id: previousConnectionId,
      to_connection_id: newConnectionId,
    });
  },

  /**
   * Cria a pesquisa CSAT e enfileira o link de avaliação para o cliente,
   * chamado ao finalizar uma conversa (useConversations.finalizeConversation).
   */
  sendCsatSurvey: async (conversationId: string, contactId: string): Promise<void> => {
    const { data: survey, error: surveyError } = await supabase
      .from('csat_surveys')
      .insert({ conversation_id: conversationId, contact_id: contactId })
      .select('token')
      .single();

    if (surveyError) {
      console.error('[API] Error creating csat_survey:', surveyError);
      throw surveyError;
    }

    const link = `${window.location.origin}/csat/${survey.token}`;

    const { error: queueError } = await supabase.from('send_queue').insert({
      conversation_id: conversationId,
      contact_id: contactId,
      message_type: 'text',
      from_type: 'system',
      content: `Como foi seu atendimento? Sua opinião é muito importante para nós! Avalie aqui: ${link}`,
      priority: 2,
    });

    if (queueError) {
      console.error('[API] Error queueing csat_survey message:', queueError);
      throw queueError;
    }
  },

  /**
   * Toggle favorite flag on a conversation
   */
  toggleConversationFavorite: async (conversationId: string, isFavorite: boolean): Promise<void> => {
    const { error } = await supabase
      .from('conversations')
      .update({ is_favorite: isFavorite })
      .eq('id', conversationId);

    if (error) {
      console.error('[API] Error toggling favorite:', error);
      throw error;
    }
  },

  /**
   * Update contact notes
   */
  updateContactNotes: async (contactId: string, notes: string): Promise<void> => {
    const { error } = await supabase
      .from('contacts')
      .update({ notes })
      .eq('id', contactId);

    if (error) {
      console.error('[API] Error updating contact notes:', error);
      throw error;
    }
  },

  /**
   * Block/unblock contact
   */
  toggleContactBlock: async (contactId: string, blocked: boolean, reason?: string): Promise<void> => {
    const { error } = await supabase
      .from('contacts')
      .update({ 
        is_blocked: blocked,
        blocked_at: blocked ? new Date().toISOString() : null,
        blocked_reason: blocked ? reason : null
      })
      .eq('id', contactId);

    if (error) {
      console.error('[API] Error toggling contact block:', error);
      throw error;
    }
  },

  /**
   * Fetch tag definitions
   */
  fetchTagDefinitions: async () => {
    const { data, error } = await supabase
      .from('tag_definitions')
      .select('*')
      .eq('is_active', true)
      .order('category', { ascending: true });
    
    if (error) {
      console.error('[API] Error fetching tag definitions:', error);
      throw error;
    }
    return data || [];
  },

  /**
   * Filas de atendimento (roteamento/categorização de conversas)
   */
  fetchQueues: async () => {
    const { data, error } = await supabase
      .from('queues')
      .select('*')
      .order('name', { ascending: true });

    if (error) {
      console.error('[API] Error fetching queues:', error);
      throw error;
    }
    return data || [];
  },

  createQueue: async (name: string, color: string): Promise<void> => {
    const { error } = await supabase.from('queues').insert({ name, color });
    if (error) {
      console.error('[API] Error creating queue:', error);
      throw error;
    }
  },

  updateQueue: async (id: string, updates: { name?: string; color?: string; is_active?: boolean }): Promise<void> => {
    const { error } = await supabase.from('queues').update(updates).eq('id', id);
    if (error) {
      console.error('[API] Error updating queue:', error);
      throw error;
    }
  },

  deleteQueue: async (id: string): Promise<void> => {
    const { error } = await supabase.from('queues').delete().eq('id', id);
    if (error) {
      console.error('[API] Error deleting queue:', error);
      throw error;
    }
  },

  /**
   * Filas atendidas por um membro da equipe (substitui o antigo enum
   * team_assignment — agora é um vínculo real fila ↔ pessoa, com telefone
   * de notificação vivendo em team_members.notification_phone)
   */
  fetchQueueIdsByMember: async (teamMemberId: string): Promise<string[]> => {
    const { data, error } = await supabase
      .from('queue_members')
      .select('queue_id')
      .eq('team_member_id', teamMemberId)
      .eq('is_active', true);
    if (error) {
      console.error('[API] Error fetching queue_members:', error);
      return [];
    }
    return (data || []).map((r: any) => r.queue_id);
  },

  setQueueIdsForMember: async (teamMemberId: string, queueIds: string[]): Promise<void> => {
    const { error: deleteError } = await supabase.from('queue_members').delete().eq('team_member_id', teamMemberId);
    if (deleteError) {
      console.error('[API] Error clearing queue_members:', deleteError);
      throw deleteError;
    }
    if (queueIds.length > 0) {
      const { error: insertError } = await supabase
        .from('queue_members')
        .insert(queueIds.map((queue_id) => ({ queue_id, team_member_id: teamMemberId })));
      if (insertError) {
        console.error('[API] Error setting queue_members:', insertError);
        throw insertError;
      }
    }
  },

  /**
   * Update contact tags
   */
  updateContactTags: async (contactId: string, tags: string[]): Promise<void> => {
    const { error } = await supabase
      .from('contacts')
      .update({ tags })
      .eq('id', contactId);
    
    if (error) {
      console.error('[API] Error updating contact tags:', error);
      throw error;
    }
  },

  /**
   * Create new tag definition
   */
  createTagDefinition: async (tag: { key: string; label: string; color: string; category: string }) => {
    const userId = await getCurrentUserId();
    
    const { data, error } = await supabase
      .from('tag_definitions')
      .insert({
        key: tag.key,
        label: tag.label,
        color: tag.color,
        category: tag.category,
        is_active: true,
        user_id: null
      })
      .select()
      .single();
    
    if (error) {
      console.error('[API] Error creating tag definition:', error);
      throw error;
    }
    return data;
  },

  /**
   * Fetch recent messages for a conversation (for deal drawer)
   */
  fetchConversationMessages: async (conversationId: string, limit: number = 10): Promise<any[]> => {
    const { data, error } = await supabase
      .from('messages')
      .select('id, content, from_type, type, sent_at, media_url')
      .eq('conversation_id', conversationId)
      .order('sent_at', { ascending: false })
      .limit(limit);

    if (error) {
      console.error('[API] Error fetching conversation messages:', error);
      return [];
    }

    return (data || []).reverse(); // Reverter para ordem cronológica
  },
};
