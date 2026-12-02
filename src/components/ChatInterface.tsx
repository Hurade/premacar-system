import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  Search, MoreVertical, Phone, Paperclip, Send, Check, CheckCheck,
  Smile, Play, Loader2, MessageSquare, Info, X, Mail,
  Tag, Bot, User, Pause, Brain, Plus, Filter, Inbox, CheckCircle, Trash2, UserPlus, ArrowLeft,
  KanbanSquare, Pencil, Lock, PenLine, Zap, Share2, AtSign, Star, Eye, Layers, Download, Repeat, Users,
  History, ChevronDown, ChevronUp, Ban, ShieldCheck, Copy, Reply, Smartphone, Mic, AlertCircle
} from 'lucide-react';
import { EmojiPicker } from './chat/EmojiPicker';
import { AiCopilotPanel } from './chat/AiCopilotPanel';
import { useIsMobile } from '@/hooks/use-mobile';
import { MessageDirection, MessageType, UIConversation, UIMessage, ConversationStatus, ApiSource, formatDateSeparator } from '../types';
import { Badge } from './ui/badge';
import { Button } from './Button';
import { useConversations } from '../hooks/useConversations';
import { useContactHistory } from '@/hooks/useContactHistory';
import { useTagDefinitions, useCreateTagDefinition } from '@/hooks/useTagDefinitions';
import { toast } from 'sonner';
import { useCompanySettings } from '@/hooks/useCompanySettings';
import { useUserRole } from '@/hooks/useUserRole';
import { api, logUserAction } from '@/services/api';
import { TagSelector } from './TagSelector';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { supabase } from '@/integrations/supabase/client';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Input } from './ui/input';
import InlineCreateContact from './chat/InlineCreateContact';
import { useConversationWindow } from '@/hooks/useConversationWindow';
import { WindowStatusBadge } from './chat/WindowStatusBadge';
import { WindowExpiredAlert } from './chat/WindowExpiredAlert';
import { PipelineDrawer } from './chat/PipelineDrawer';
import { HistorySessionBlock } from './chat/HistorySessionBlock';
import { VoiceCallsPanel } from './chat/VoiceCallsPanel';
import { useApprovedMetaTemplates } from '@/hooks/useMetaTemplates';
import { useQuickReplies } from '@/hooks/useQuickReplies';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { WeeklyMessageBlock } from './chat/WeeklyMessageBlock';
import {
  ConversationMessageWeek,
  fetchAllConversationMessages,
  fetchConversationMessageWeeks,
  getConversationWeekStart,
  isConversationWeekWithinLastSevenDays,
} from '@/lib/conversationMessageWeeks';

type FilterType = 'all' | 'unread' | 'favorite';
type StatusFilter = 'all' | 'nina' | 'human' | 'paused';

interface ContactOption {
  id: string;
  name: string | null;
  phone_number: string;
}

const ChatInterface: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const queryClient = useQueryClient();
  const { conversations, loading, sendMessage, sendMediaMessage, sendAudioMessage, sendInternalNote, updateStatus, markAsRead, assignConversation, assignQueue, toggleContactTag, transferConnection, toggleFavorite, finalizeConversation, deleteConversation, deleteMessage, createConversation, refetch, fetchAndAddConversation } = useConversations();
  const { sdrName, companyName } = useCompanySettings();
  const { currentUserName, isAdmin, isManager, teamMemberId } = useUserRole();
  const canSupervise = isAdmin || isManager;
  const signatureName = currentUserName || sdrName;
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [replyingTo, setReplyingTo] = useState<UIMessage | null>(null);
  const [messageInfoFor, setMessageInfoFor] = useState<UIMessage | null>(null);
  const [showProfileInfo, setShowProfileInfo] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const { data: availableTagsData } = useTagDefinitions();
  const availableTags = availableTagsData || [];
  const createTagDefinition = useCreateTagDefinition();
  const [isTagSelectorOpen, setIsTagSelectorOpen] = useState(false);
  const [teamMembers, setTeamMembers] = useState<any[]>([]);
  const [notesValue, setNotesValue] = useState('');
  const [isSavingNotes, setIsSavingNotes] = useState(false);
  
  // Novos estados de filtro
  const [filterType, setFilterType] = useState<FilterType>('all');
  const [filterTag, setFilterTag] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [excludedTags, setExcludedTags] = useState<string[]>([]);
  const [filterAssignedUser, setFilterAssignedUser] = useState<string | null>(null);
  const [filterQueue, setFilterQueue] = useState<string | null>(null);
  const [queues, setQueues] = useState<any[]>([]);
  const [spyConversationId, setSpyConversationId] = useState<string | null>(null);

  // Estados para modais de confirmação
  const [showFinalizeDialog, setShowFinalizeDialog] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [isProcessingAction, setIsProcessingAction] = useState(false);
  
  // Estados para modal de nova conversa
  const [showNewConversationModal, setShowNewConversationModal] = useState(false);
  const [contactsList, setContactsList] = useState<ContactOption[]>([]);
  const [contactSearchQuery, setContactSearchQuery] = useState('');
  const [isCreatingConversation, setIsCreatingConversation] = useState(false);
  const [selectedContactForConv, setSelectedContactForConv] = useState<ContactOption | null>(null);
  const [selectedTagsForConv, setSelectedTagsForConv] = useState<string[]>([]);
  const [selectedApiSource, setSelectedApiSource] = useState<'meta' | 'evolution'>('evolution');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [selectedConnectionId, setSelectedConnectionId] = useState('');
  const [selectedQueueId, setSelectedQueueId] = useState('');
  const [newContactMode, setNewContactMode] = useState(false);
  const [prefillContactName, setPrefillContactName] = useState<string | null>(null);
  const [prefillContactPhone, setPrefillContactPhone] = useState('');
  const [pendingSharedContactKey, setPendingSharedContactKey] = useState<string | null>(null);
  // Audio player state
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const [audioDurations, setAudioDurations] = useState<Record<string, number>>({});
  const [audioProgress, setAudioProgress] = useState<Record<string, number>>({});
  const audioRefs = useRef<Record<string, HTMLAudioElement>>({});
  const refetchedForConvParam = useRef<string | null>(null);
  
  // Pipeline Drawer
  const [showPipelineDrawer, setShowPipelineDrawer] = useState(false);
  // Contact inline editing
  const [isEditingContact, setIsEditingContact] = useState(false);
  const [editContactName, setEditContactName] = useState('');
  const [editContactEmail, setEditContactEmail] = useState('');
  const [editContactCompany, setEditContactCompany] = useState('');
  const [isSavingContact, setIsSavingContact] = useState(false);
  // Local overrides so UI reflects saved values without waiting for hook refetch
  const [contactOverrides, setContactOverrides] = useState<Record<string, { name: string; email: string; oficina: string }>>({});

  // New feature states
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [signatureEnabled, setSignatureEnabled] = useState(true);
  const [isInternalMode, setIsInternalMode] = useState(false);
  const [showCopilot, setShowCopilot] = useState(false);
  // Antes vivia só em localStorage ('prema_quick_replies') — sumia com
  // limpeza de cache/troca de navegador e nunca era visto pelo resto da
  // equipe. Agora persiste de verdade, compartilhado (ver useQuickReplies).
  // Gestão (criar/editar/apagar) fica só em Configurações — aqui só usa
  // pra autocompletar no input quando o atendente digita "/".
  const { replies: quickReplies } = useQuickReplies();
  const [showQuickRepliesPanel, setShowQuickRepliesPanel] = useState(false);
  const [isUploadingFile, setIsUploadingFile] = useState(false);
  const [sharedContactStatus, setSharedContactStatus] = useState<Record<string, 'exists' | 'added'>>({});
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [isSendingAudio, setIsSendingAudio] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);

  const activeChat = conversations.find(c => c.id === selectedChatId);
  const {
    data: activeConversationWeeks = [],
    isLoading: isLoadingConversationWeeks,
    isError: hasConversationWeeksError,
    refetch: refetchConversationWeeks,
  } = useQuery({
    queryKey: ['conversation-message-weeks', activeChat?.id],
    queryFn: () => fetchConversationMessageWeeks([activeChat!.id]),
    enabled: !!activeChat?.id,
    staleTime: 30_000,
    refetchInterval: 30_000,
  });
  const activeMessageWeeks = useMemo(() => {
    if (activeConversationWeeks.length > 0 || !activeChat?.messages.length) {
      return activeConversationWeeks;
    }

    const messageCounts = new Map<string, number>();
    activeChat.messages.forEach((message) => {
      const weekStart = getConversationWeekStart(message.sentAt);
      messageCounts.set(weekStart, (messageCounts.get(weekStart) || 0) + 1);
    });

    return [...messageCounts.entries()]
      .map(([weekStart, messageCount]) => ({
        conversationId: activeChat.id,
        weekStart,
        messageCount,
      }))
      .sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  }, [activeChat, activeConversationWeeks]);
  const isSpyMode = canSupervise && spyConversationId !== null && spyConversationId === selectedChatId;
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const isAtBottomRef = useRef(true);
  const autoScrolledConversationId = useRef<string | null>(null);
  const previousLatestMessageRef = useRef<{ conversationId: string; messageId: string | null } | null>(null);

  // Histórico de conversas anteriores do mesmo contato (outras conexões/filas/atendentes)
  const [showPriorHistory, setShowPriorHistory] = useState(false);
  const {
    sessions: priorHistorySessions,
    totalMessages: priorHistoryMessageCount,
    error: priorHistoryError,
    refetch: refetchPriorHistory,
  } = useContactHistory(
    activeChat?.contactId,
    { excludeConversationId: activeChat?.id, enabled: !!activeChat }
  );

  useEffect(() => {
    setShowPriorHistory((activeChat?.messages.length ?? 0) === 0);
    setReplyingTo(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChatId]);

  const handleExportConversation = async (chat: UIConversation) => {
    let messages: UIMessage[];
    try {
      messages = await fetchAllConversationMessages(chat.id);
    } catch (error) {
      console.error('[ChatInterface] Error loading conversation for export:', error);
      toast.error('Erro ao carregar o histórico para exportação');
      return;
    }

    const header = 'Data,Remetente,Tipo,Conteudo\n';
    const rows = messages.map(m => {
      const remetente = m.isInternal ? 'Nota Interna' : m.direction === MessageDirection.OUTGOING ? (m.senderName || 'Atendente') : chat.contactName;
      const conteudo = (m.content || '').replace(/"/g, '""').replace(/\n/g, ' ');
      return `"${m.sentAt}","${remetente}","${m.type}","${conteudo}"`;
    }).join('\n');

    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `conversa_${chat.contactName.replace(/\s+/g, '_')}_${chat.protocolNumber || chat.id}.csv`;
    link.click();
    URL.revokeObjectURL(url);

    logUserAction('export_messages', 'conversation', chat.id);
  };
  
  // 24h Window hook for Meta API
  const {
    windowStatus,
    canSendFreeMessage,
    hoursRemaining,
    hoursSinceExpired,
    expiredAt,
    loading: windowLoading,
    refetch: refetchWindow,
  } = useConversationWindow(selectedChatId, activeChat?.apiSource);

  // Approved Meta templates for new conversation modal
  const { data: approvedMetaTemplates = [] } = useApprovedMetaTemplates();

  // Active WhatsApp connections for new conversation modal e para
  // transferir uma conversa existente entre conexões
  const { data: activeConnections = [] } = useQuery({
    queryKey: ['whatsapp-connections-active'],
    queryFn: async () => {
      const { data } = await supabase
        .from('whatsapp_connections')
        .select('id, name, phone_number, is_connected, api_type')
        .eq('is_active', true)
        .eq('is_connected', true)
        .order('name');
      return data || [];
    }
  });

  // Format audio time helper
  const formatAudioTime = (seconds: number): string => {
    if (!seconds || isNaN(seconds)) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  // Load team members
  useEffect(() => {
    api.fetchTeam().then(setTeamMembers).catch(err => {
      console.error('Error loading team members:', err);
    });

    api.fetchQueues().then(setQueues).catch(err => {
      console.error('Error loading queues:', err);
    });
  }, []);

  // Handle URL params for conversation selection and new contact
  useEffect(() => {
    const conversationParam = searchParams.get('conversation');
    const newContactParam = searchParams.get('newContact');
    
    if (conversationParam) {
      if (conversations.some(c => c.id === conversationParam)) {
        setSelectedChatId(conversationParam);
        refetchedForConvParam.current = null;
        searchParams.delete('conversation');
        setSearchParams(searchParams, { replace: true });
      } else if (!loading && refetchedForConvParam.current !== conversationParam) {
        // Conversa não está na lista ainda. Pode ser só uma reabertura recente
        // (refetch resolve) OU um link direto (ex: "Ver Conversa Completa" no
        // Pipeline) pra uma conversa de disparo sem resposta do cliente — essas
        // ficam de fora da lista normal do Chat de propósito, então um refetch
        // comum nunca a encontra. Busca essa conversa específica direto,
        // ignorando esse filtro (o pedido de ver ela é explícito).
        refetchedForConvParam.current = conversationParam;
        fetchAndAddConversation(conversationParam, true).then((found) => {
          if (!found) {
            toast.error('Conversa não encontrada');
          }
        });
      }
    } else if (newContactParam && !isCreatingConversation && !showNewConversationModal) {
      // Não cria a conversa direto — abre o modal "Nova Conversa" já com o
      // contato selecionado, pra sempre passar pela escolha obrigatória de
      // Conexão + Fila, não importa a tela de origem (Contatos, Proposta, etc).
      setIsCreatingConversation(true);
      (async () => {
        try {
          const { data: contact } = await supabase
            .from('contacts')
            .select('id, name, phone_number')
            .eq('id', newContactParam)
            .maybeSingle();

          if (contact) {
            setSelectedContactForConv(contact);
            setSelectedTagsForConv([]);
            setSelectedApiSource('evolution');
            setSelectedTemplateId('');
            setSelectedConnectionId('');
            setSelectedQueueId('');
            setNewContactMode(false);
            setShowNewConversationModal(true);
          } else {
            toast.error('Contato não encontrado');
          }
          searchParams.delete('newContact');
          searchParams.delete('phone');
          setSearchParams(searchParams, { replace: true });
        } finally {
          setIsCreatingConversation(false);
        }
      })();
    }
    // Removido: auto-seleção do primeiro chat ao entrar na página
  }, [conversations, loading, selectedChatId, searchParams, setSearchParams, isCreatingConversation, showNewConversationModal, refetch, fetchAndAddConversation]);

  // Mark as read when selecting conversation
  useEffect(() => {
    if (selectedChatId && (activeChat?.unreadCount ?? 0) > 0) {
      markAsRead(selectedChatId);
    }
  }, [selectedChatId, activeChat?.unreadCount, markAsRead]);

  // Sync notes value with active chat
  useEffect(() => {
    if (activeChat) {
      setNotesValue(activeChat.notes || '');
    }
  }, [activeChat?.id]);

  // Handle notes save on blur
  const handleNotesBlur = async () => {
    if (!activeChat || notesValue === (activeChat.notes || '')) return;
    
    setIsSavingNotes(true);
    try {
      await api.updateContactNotes(activeChat.contactId, notesValue);
      toast.success('Notas salvas');
    } catch (error) {
      console.error('Error saving notes:', error);
      toast.error('Erro ao salvar notas');
    } finally {
      setIsSavingNotes(false);
    }
  };

  // Reset edit mode when active chat changes
  useEffect(() => {
    setIsEditingContact(false);
    setShowPipelineDrawer(false);
  }, [selectedChatId]);

  const handleStartEditContact = async () => {
    if (!activeChat) return;
    setEditContactName(contactOverrides[activeChat.contactId]?.name ?? activeChat.contactName ?? '');
    setEditContactEmail(contactOverrides[activeChat.contactId]?.email ?? activeChat.contactEmail ?? '');
    // Fetch company (oficina) from DB on demand
    try {
      const { data } = await supabase
        .from('contacts')
        .select('oficina')
        .eq('id', activeChat.contactId)
        .maybeSingle();
      setEditContactCompany(contactOverrides[activeChat.contactId]?.oficina ?? data?.oficina ?? '');
    } catch {
      setEditContactCompany(contactOverrides[activeChat.contactId]?.oficina ?? '');
    }
    setIsEditingContact(true);
  };

  const handleSaveContact = async () => {
    if (!activeChat) return;
    setIsSavingContact(true);
    try {
      const { error } = await supabase
        .from('contacts')
        .update({ name: editContactName, email: editContactEmail || null, oficina: editContactCompany || null })
        .eq('id', activeChat.contactId);
      if (error) throw error;
      setContactOverrides(prev => ({
        ...prev,
        [activeChat.contactId]: { name: editContactName, email: editContactEmail, oficina: editContactCompany },
      }));
      toast.success('Contato atualizado!');
      setIsEditingContact(false);
    } catch (error) {
      console.error('Error saving contact:', error);
      toast.error('Erro ao salvar contato');
    } finally {
      setIsSavingContact(false);
    }
  };

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const container = messagesContainerRef.current;
    if (!container) {
      messagesEndRef.current?.scrollIntoView({ behavior, block: 'end' });
      return;
    }

    container.scrollTo({
      top: container.scrollHeight,
      behavior,
    });
  }, []);

  const latestActiveMessageId = activeChat?.messages[activeChat.messages.length - 1]?.id ?? null;

  useEffect(() => {
    autoScrolledConversationId.current = null;
    isAtBottomRef.current = true;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => scrollToBottom('auto'));
    });
  }, [selectedChatId, scrollToBottom]);

  useEffect(() => {
    if (!activeChat?.id) {
      previousLatestMessageRef.current = null;
      return;
    }

    const previous = previousLatestMessageRef.current;
    previousLatestMessageRef.current = {
      conversationId: activeChat.id,
      messageId: latestActiveMessageId,
    };

    if (
      previous?.conversationId === activeChat.id &&
      previous.messageId !== latestActiveMessageId &&
      isAtBottomRef.current
    ) {
      requestAnimationFrame(() => scrollToBottom());
    }
  }, [activeChat?.id, latestActiveMessageId, scrollToBottom]);

  const handleLatestWeekReady = useCallback(() => {
    if (
      !activeChat?.id ||
      autoScrolledConversationId.current === activeChat.id ||
      !isAtBottomRef.current
    ) {
      return;
    }
    autoScrolledConversationId.current = activeChat.id;
    requestAnimationFrame(() => scrollToBottom('auto'));
  }, [activeChat?.id, scrollToBottom]);

  useEffect(() => {
    if (
      !activeChat?.id ||
      isLoadingConversationWeeks ||
      autoScrolledConversationId.current === activeChat.id ||
      !isAtBottomRef.current
    ) {
      return;
    }

    const latestWeek = activeMessageWeeks[activeMessageWeeks.length - 1];
    if (!latestWeek || !isConversationWeekWithinLastSevenDays(latestWeek.weekStart)) {
      autoScrolledConversationId.current = activeChat.id;
      requestAnimationFrame(() => scrollToBottom('auto'));
    }
  }, [
    activeChat?.id,
    activeMessageWeeks,
    isLoadingConversationWeeks,
    scrollToBottom,
  ]);

  const handleToggleTag = async (tagKey: string) => {
    if (!activeChat) return;
    await toggleContactTag(activeChat.id, tagKey);
  };

  const handleCreateTag = async (tag: { key: string; label: string; color: string; category: string }) => {
    try {
      const newTag = await createTagDefinition.mutateAsync(tag);

      // Adicionar a tag ao contato automaticamente — grava o LABEL, igual
      // ao resto do sistema (contacts.tags guarda o nome, não a key slugificada).
      if (activeChat) {
        await toggleContactTag(activeChat.id, newTag.label);
      }
    } catch (error) {
      console.error('Error creating tag:', error);
    }
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!inputText.trim() || !activeChat) return;

    let content = inputText.trim();
    setInputText('');
    setShowQuickRepliesPanel(false);
    const replyToId = replyingTo?.id ?? null;
    setReplyingTo(null);

    if (isInternalMode) {
      await sendInternalNote(activeChat.id, content, signatureName || undefined);
      return;
    }

    // Block free messages if Meta 24h window is expired
    if (activeChat.apiSource === 'meta' && !canSendFreeMessage) {
      toast.error('Janela de 24h expirada. Use um template para retomar a conversa.');
      return;
    }

    if (signatureEnabled && signatureName) {
      content = `${signatureName}:\n${content}`;
    }

    await sendMessage(activeChat.id, content, replyToId);
  };

  const handleReplyToMessage = (msg: UIMessage) => {
    setReplyingTo(msg);
    textareaRef.current?.focus();
  };

  const handleCopyMessage = async (msg: UIMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      toast.success('Mensagem copiada');
    } catch (err) {
      console.error('[ChatInterface] Error copying message:', err);
      toast.error('Não foi possível copiar');
    }
  };

  const handleDeleteMessage = async (msg: UIMessage) => {
    if (!activeChat) return;
    if (!confirm('Apagar esta mensagem?')) return;
    try {
      const { deletedOnWhatsapp } = await deleteMessage(activeChat.id, msg.id);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['conversation-week-messages', activeChat.id],
        }),
        queryClient.invalidateQueries({
          queryKey: ['conversation-message-weeks', activeChat.id],
        }),
        queryClient.invalidateQueries({ queryKey: ['contact-history', activeChat.contactId] }),
      ]);
      toast.success(deletedOnWhatsapp ? 'Mensagem apagada também no WhatsApp' : 'Mensagem removida do sistema');
    } catch (err) {
      console.error('[ChatInterface] Error deleting message:', err);
      toast.error('Erro ao apagar mensagem');
    }
  };

  // "📇 Contato compartilhado: Nome (+55 11 99690-1533)" — mensagem de vCard
  // recebida do WhatsApp (whatsapp-webhook/meta-webhook só guardam como
  // texto formatado, sem campos estruturados — parseia aqui na exibição).
  const parseSharedContact = (content: string): { name: string; phone: string | null } | null => {
    const match = content.match(/^📇 Contato compartilhado: (.+?)(?:\s\(([^)]+)\))?$/);
    if (!match) return null;
    return { name: match[1].trim(), phone: match[2]?.trim() || null };
  };


  const uploadAndSendAttachment = async (file: File) => {
    if (!activeChat) return;
    if (file.size === 0) {
      // Clipboard de print colado rápido demais depois do Print Screen às
      // vezes entrega um arquivo vazio (o SO ainda não terminou de escrever
      // a imagem na área de transferência) — sem essa checagem, isso virava
      // uma mensagem de imagem "quebrada" enviada de verdade pro cliente.
      toast.error('Arquivo vazio — tente colar o print de novo');
      return;
    }
    setIsUploadingFile(true);
    try {
      await sendMediaMessage(activeChat.id, file);
      toast.success('Arquivo enviado');
    } catch (err) {
      console.error('[ChatInterface] File upload error:', err);
      const errorMessage = err instanceof Error ? err.message : 'Erro inesperado';
      toast.error(`Erro ao enviar arquivo: ${errorMessage}`);
    } finally {
      setIsUploadingFile(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await uploadAndSendAttachment(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Cola (Ctrl+V) uma imagem/print copiado direto na área de mensagem —
  // sem precisar salvar o arquivo antes pra depois escolher pelo clipe.
  const handlePasteAttachment = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items || !activeChat) return;

    const fileItem = Array.from(items).find(item => item.kind === 'file');
    if (!fileItem) return; // sem arquivo colado, deixa o paste de texto normal acontecer

    e.preventDefault();
    const file = fileItem.getAsFile();
    if (!file) return;

    const ext = file.type.split('/')[1] || 'png';
    const namedFile = new File([file], `print-${Date.now()}.${ext}`, { type: file.type });
    await uploadAndSendAttachment(namedFile);
  };

  const stopRecordingTimer = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
  };

  const stopRecordingStream = () => {
    recordingStreamRef.current?.getTracks().forEach(track => track.stop());
    recordingStreamRef.current = null;
  };

  const startAudioRecording = async () => {
    if (!activeChat) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStreamRef.current = stream;
      audioChunksRef.current = [];

      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.start();
      setIsRecordingAudio(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = setInterval(() => setRecordingSeconds(s => s + 1), 1000);
    } catch (err) {
      console.error('[ChatInterface] Error starting audio recording:', err);
      toast.error('Não foi possível acessar o microfone. Verifique a permissão do navegador.');
    }
  };

  const cancelAudioRecording = () => {
    mediaRecorderRef.current?.stop();
    stopRecordingStream();
    stopRecordingTimer();
    audioChunksRef.current = [];
    setIsRecordingAudio(false);
    setRecordingSeconds(0);
  };

  const finishAudioRecording = () => {
    if (!mediaRecorderRef.current || !activeChat) return;
    const recorder = mediaRecorderRef.current;
    const conversationId = activeChat.id;
    const durationSeconds = recordingSeconds;

    recorder.onstop = async () => {
      stopRecordingStream();
      setIsRecordingAudio(false);
      setRecordingSeconds(0);

      const audioBlob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
      audioChunksRef.current = [];

      if (audioBlob.size === 0) return;

      setIsSendingAudio(true);
      try {
        await sendAudioMessage(conversationId, audioBlob, durationSeconds);
      } catch (err) {
        console.error('[ChatInterface] Error sending recorded audio:', err);
      } finally {
        setIsSendingAudio(false);
      }
    };

    stopRecordingTimer();
    recorder.stop();
  };

  const formatRecordingTime = (totalSeconds: number) => {
    const m = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
    const s = (totalSeconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setInputText(val);
    if (val.startsWith('/') && quickReplies.length > 0) {
      setShowQuickRepliesPanel(true);
    } else {
      setShowQuickRepliesPanel(false);
    }
  };

  const filteredQuickReplies = quickReplies.filter(qr =>
    inputText === '/' || qr.trigger.toLowerCase().includes(inputText.slice(1).toLowerCase())
  );

  const expandQuickReply = (text: string): string => {
    const hour = new Date().getHours();
    const saudacao = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
    const nome = activeChat?.contactName?.split(' ')[0] || '';
    return text
      .replace(/\{\{nome\}\}/g, nome)
      .replace(/\{\{saudacao\}\}/g, saudacao);
  };

  const handleStatusChange = async (status: ConversationStatus) => {
    if (!activeChat) return;
    try {
      await updateStatus(activeChat.id, status);
    } catch (error) {
      console.error('Error updating conversation status:', error);
      toast.error('Erro ao atualizar status da conversa');
      return;
    }

    // "Assumir conversa" atribui explicitamente ao atendente que clicou.
    if (status === 'human' && teamMemberId) {
      try {
        await assignConversation(activeChat.id, teamMemberId);
      } catch (error) {
        console.error('Error assigning conversation while taking it:', error);
        toast.error('Status atualizado, mas não foi possível assumir a conversa');
      }
    }
  };

  const handleTransferConnection = async (connection: { id: string; name: string; api_type: string }) => {
    if (!activeChat) return;
    try {
      await transferConnection(activeChat.id, {
        id: connection.id,
        name: connection.name,
        api_type: connection.api_type as 'evolution' | 'meta_official',
      });
      toast.success(`Conversa transferida para ${connection.name}`);
    } catch (error) {
      console.error('Error transferring connection:', error);
      toast.error('Erro ao transferir conexão');
    }
  };

  // Transferir o atendimento (responsável) e/ou a fila da conversa ativa
  // para outro usuário/setor — mesma regra de negócio de assignConversation/
  // assignQueue já usadas no painel de perfil, só que acessível direto do
  // header. RLS deste sistema é permissiva (single-tenant): qualquer membro
  // autenticado pode transferir para qualquer atendente/fila, sem
  // restrição de visibilidade por fila (queue_members só define quem é
  // notificado no WhatsApp, não quem pode ver/assumir a conversa).
  const handleTransferUser = async (userId: string | null) => {
    if (!activeChat) return;
    try {
      await assignConversation(activeChat.id, userId);
      const member = teamMembers.find(m => m.id === userId);
      toast.success(member ? `Atendimento transferido para ${member.name}` : 'Atendimento removido do responsável atual');
    } catch (error) {
      console.error('Error transferring conversation to user:', error);
      toast.error('Erro ao transferir atendimento');
    }
  };

  const handleTransferQueue = async (queueId: string | null) => {
    if (!activeChat) return;
    try {
      await assignQueue(activeChat.id, queueId);
      const queue = queues.find(q => q.id === queueId);
      toast.success(queue ? `Conversa movida para a fila ${queue.name}` : 'Conversa removida da fila');
    } catch (error) {
      console.error('Error transferring conversation to queue:', error);
      toast.error('Erro ao mover conversa de fila');
    }
  };

  const handleToggleContactBlock = async () => {
    if (!activeChat) return;
    const label = activeChat.contactName;

    if (!activeChat.contactIsBlocked) {
      if (!confirm(`Bloquear ${label}?\n\nMensagens recebidas desse número serão ignoradas e ele deixará de receber campanhas/disparos automáticos.`)) return;
      const reason = window.prompt('Motivo do bloqueio (opcional):') || undefined;
      try {
        await api.toggleContactBlock(activeChat.contactId, true, reason);
        toast.success('Contato bloqueado');
        refetch();
      } catch (error) {
        console.error('Error blocking contact:', error);
        toast.error('Erro ao bloquear contato');
      }
    } else {
      if (!confirm(`Desbloquear ${label}?`)) return;
      try {
        await api.toggleContactBlock(activeChat.contactId, false);
        toast.success('Contato desbloqueado');
        refetch();
      } catch (error) {
        console.error('Error unblocking contact:', error);
        toast.error('Erro ao desbloquear contato');
      }
    }
  };

  const handleFinalizeConversation = async () => {
    if (!activeChat) return;
    setIsProcessingAction(true);
    try {
      await finalizeConversation(activeChat.id);
      setShowFinalizeDialog(false);
      setSelectedChatId(null);
      toast.success('Atendimento finalizado com sucesso');
    } catch (error) {
      console.error('Error finalizing conversation:', error);
      toast.error('Erro ao finalizar atendimento');
    } finally {
      setIsProcessingAction(false);
    }
  };

  const handleDeleteConversation = async () => {
    if (!activeChat) return;
    setIsProcessingAction(true);
    try {
      await deleteConversation(activeChat.id);
      setShowDeleteDialog(false);
      setSelectedChatId(null);
      toast.success('Conversa excluída com sucesso');
    } catch (error) {
      console.error('Error deleting conversation:', error);
      toast.error('Erro ao excluir conversa');
    } finally {
      setIsProcessingAction(false);
    }
  };

  // Busca server-side de contatos para modal de nova conversa
  const searchContacts = useCallback(async (query: string) => {
    try {
      let q = supabase
        .from('contacts')
        .select('id, name, phone_number')
        .order('name', { ascending: true })
        .limit(50);

      if (query.trim()) {
        q = q.or(`name.ilike.%${query}%,phone_number.ilike.%${query}%`);
      }

      const { data, error } = await q;
      if (error) throw error;
      setContactsList(data || []);
    } catch (err) {
      console.error('Error searching contacts:', err);
      toast.error('Erro ao buscar contatos');
    }
  }, []);

  // Debounce contact search
  useEffect(() => {
    if (!showNewConversationModal) return;
    const timer = setTimeout(() => {
      searchContacts(contactSearchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [contactSearchQuery, showNewConversationModal, searchContacts]);

  const handleOpenNewConversationModal = () => {
    setContactSearchQuery('');
    setSelectedContactForConv(null);
    setSelectedTagsForConv([]);
    setSelectedApiSource('evolution');
    setSelectedTemplateId('');
    setSelectedConnectionId('');
    setSelectedQueueId('');
    setNewContactMode(false);
    setPrefillContactName(null);
    setPrefillContactPhone('');
    setPendingSharedContactKey(null);
    setShowNewConversationModal(true);
    searchContacts('');
  };

  // Contato criado inline vira o contato selecionado, para passar pelo
  // mesmo passo de Conexão + Fila obrigatórias que os demais fluxos
  // (não cria a conversa direto — evita duplicar a validação em dois lugares).
  const handleInlineContactCreated = (contactId: string, name: string | null, phoneNumber: string) => {
    setNewContactMode(false);
    setSelectedContactForConv({ id: contactId, name, phone_number: phoneNumber });
    if (pendingSharedContactKey) {
      setSharedContactStatus((prev) => ({ ...prev, [pendingSharedContactKey]: 'added' }));
      setPendingSharedContactKey(null);
    }
  };

  // Clique em "Adicionar aos contatos" num card de contato compartilhado do
  // WhatsApp: em vez de criar direto, abre o mesmo modal de "Nova Conversa"
  // já preenchido (ou já com o contato existente selecionado), pra também
  // guiar o usuário a iniciar a conversa — não só cadastrar.
  const handleAddSharedContact = async (name: string, rawPhone: string) => {
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length < 10) {
      toast.error('Número de telefone inválido pra salvar');
      return;
    }
    const phone = digits.startsWith('55') ? digits : `55${digits}`;

    try {
      const { data: existing } = await supabase
        .from('contacts')
        .select('id, name, phone_number')
        .eq('phone_number', phone)
        .maybeSingle();

      setContactSearchQuery('');
      setSelectedTagsForConv([]);
      setSelectedApiSource('evolution');
      setSelectedTemplateId('');
      setSelectedConnectionId('');
      setSelectedQueueId('');

      if (existing) {
        setSharedContactStatus((prev) => ({ ...prev, [phone]: 'exists' }));
        setPendingSharedContactKey(null);
        setNewContactMode(false);
        setSelectedContactForConv({ id: existing.id, name: existing.name, phone_number: existing.phone_number });
      } else {
        setPendingSharedContactKey(phone);
        setPrefillContactName(name);
        setPrefillContactPhone(phone);
        setSelectedContactForConv(null);
        setNewContactMode(true);
      }
      setShowNewConversationModal(true);
    } catch (err) {
      console.error('[ChatInterface] Error preparing shared contact:', err);
      toast.error('Erro ao abrir cadastro do contato');
    }
  };

  const handleSelectContactForConv = (contact: ContactOption) => {
    setSelectedContactForConv(contact);
  };

  const handleToggleTagForConv = (tagKey: string) => {
    setSelectedTagsForConv(prev => 
      prev.includes(tagKey) 
        ? prev.filter(t => t !== tagKey)
        : [...prev, tagKey]
    );
  };

  // Conexões compatíveis com a API escolhida (Evolution vs Meta) — toda
  // conversa nova precisa de conexão e fila explícitas, não importa a tela
  // de origem (Contatos, Proposta, ou o próprio botão "Nova Conversa").
  const connectionsForSelectedApi = activeConnections.filter(c =>
    selectedApiSource === 'meta' ? c.api_type === 'meta_official' : c.api_type === 'evolution'
  );

  const handleStartNewConversation = async () => {
    if (!selectedContactForConv) return;
    if (selectedApiSource === 'meta' && !selectedTemplateId) {
      toast.error('Selecione um template para iniciar conversa via Meta API');
      return;
    }
    if (!selectedConnectionId) {
      toast.error('Selecione qual conexão usar');
      return;
    }
    if (!selectedQueueId) {
      toast.error('Selecione qual fila vai atender esta conversa');
      return;
    }

    setIsCreatingConversation(true);
    try {
      // Atualizar tags do contato se selecionadas
      if (selectedTagsForConv.length > 0) {
        await api.updateContactTags(selectedContactForConv.id, selectedTagsForConv);
      }

      const newConvId = await createConversation(
        selectedContactForConv.id,
        selectedApiSource,
        selectedApiSource === 'meta' ? selectedTemplateId : undefined,
        selectedConnectionId,
        selectedQueueId,
        teamMemberId
      );
      setSelectedChatId(newConvId);
      setShowNewConversationModal(false);
      toast.success(`Conversa iniciada via ${selectedApiSource === 'meta' ? 'Meta API' : 'Evolution API'}!`);
    } catch (err) {
      console.error('Error starting conversation:', err);
      toast.error('Erro ao iniciar conversa');
    } finally {
      setIsCreatingConversation(false);
    }
  };


  // Regra 1 (qualquer aba/filtro): uma vez que a conversa saiu da IA
  // (humano ou pausada) e já está atribuída a alguém, atendente comum só
  // vê a própria. Conversas ainda sem responsável (recém roteadas pra
  // fila, ninguém assumiu ainda) continuam visíveis pra todos os
  // atendentes, senão ninguém conseguiria assumi-las. Gerente/admin não
  // têm essa restrição — veem tudo em "Todas".
  const isHiddenFromAgent = (chat: UIConversation) =>
    chat.status !== 'nina' &&
    !canSupervise &&
    !!chat.assignedUserId &&
    chat.assignedUserId !== teamMemberId;

  // Regra 2 (só dentro da aba/filtro "Atendendo"): essa aba é sempre uma
  // visão pessoal — "o que eu estou atendendo agora" — mesmo pra
  // gerente/admin, senão perderia o sentido. Usada tanto no contador da
  // aba quanto no filtro em si (aplicada só quando statusFilter==='human').
  const isHiddenInAttendingTab = (chat: UIConversation) =>
    chat.status === 'human' && !!chat.assignedUserId && chat.assignedUserId !== teamMemberId;

  const filteredConversations = conversations.filter(chat => {
    if (isHiddenFromAgent(chat)) {
      return false;
    }

    if (statusFilter === 'human' && isHiddenInAttendingTab(chat)) {
      return false;
    }

    // Filtro por não lidas
    if (filterType === 'unread' && chat.unreadCount === 0) {
      return false;
    }

    // Filtro por favoritas
    if (filterType === 'favorite' && !chat.isFavorite) {
      return false;
    }

    // Filtro por status da conversa
    if (statusFilter !== 'all' && chat.status !== statusFilter) {
      return false;
    }

    // Filtro por membro da equipe atribuído
    if (filterAssignedUser && chat.assignedUserId !== filterAssignedUser) {
      return false;
    }

    // Filtro por fila de atendimento
    if (filterQueue && chat.queueId !== filterQueue) {
      return false;
    }

    // Filtro por tag (incluir apenas conversas com esta tag)
    if (filterTag && !chat.tags.some(t => t.toLowerCase() === filterTag.toLowerCase())) {
      return false;
    }
    
    // Excluir conversas que tenham alguma das tags excluídas (case-insensitive
    // — a mesma tag existe salva com grafias diferentes em contatos distintos)
    if (excludedTags.length > 0 && excludedTags.some(tag => chat.tags.some(ct => ct.toLowerCase() === tag.toLowerCase()))) {
      return false;
    }
    
    // Filtro por busca
    if (!searchQuery) return true;
    const query = searchQuery.toLowerCase();
    return (
      chat.contactName.toLowerCase().includes(query) ||
      chat.contactPhone.includes(query) ||
      chat.lastMessage.toLowerCase().includes(query) ||
      (chat.protocolNumber?.toLowerCase().includes(query) ?? false)
    );
  });

  const renderStatusBadge = (chat: UIConversation) => {
    // "Humano" fica redundante quando já tem um atendente atribuído — a
    // badge de responsável (renderAssignmentBadges) já identifica quem
    // está atendendo. Só mostra "Humano" pra sinalizar que ainda está fora
    // da IA mas ninguém assumiu (sem atendente atribuído).
    if (chat.status === 'human' && chat.assignedUserId) {
      return null;
    }
    const config = {
      nina: { label: sdrName, icon: Bot, color: 'bg-violet-500/20 text-violet-400 border-violet-500/30' },
      human: { label: 'Humano', icon: User, color: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30' },
      paused: { label: 'Pausado', icon: Pause, color: 'bg-amber-500/20 text-amber-400 border-amber-500/30' }
    };
    const { label, icon: Icon, color } = config[chat.status];
    return (
      <span className={`px-2 py-0.5 rounded-md text-[10px] font-medium border flex items-center gap-1 ${color}`}>
        <Icon className="w-3 h-3" />
        {label}
      </span>
    );
  };

  const renderApiSourceBadge = (apiSource: ApiSource, connectionName?: string | null) => {
    if (apiSource === 'meta') {
      return (
        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold flex items-center gap-1 bg-blue-500/20 text-blue-400 border border-blue-500/30">
          <span className="w-1.5 h-1.5 rounded-full bg-blue-400"></span>
          {connectionName || 'Meta'}
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold flex items-center gap-1 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
        {connectionName || 'Evolution'}
      </span>
    );
  };

  // Badges de atendente responsável, fila e tags — usado tanto no header
  // da conversa quanto no card da lista lateral, pra sempre mostrar o
  // mesmo conjunto de informação nos dois lugares.
  const renderAssignmentBadges = (chat: UIConversation) => {
    const assignedMember = teamMembers.find(m => m.id === chat.assignedUserId);
    const assignedQueue = queues.find(q => q.id === chat.queueId);
    return (
      <>
        {assignedMember && (
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] font-medium border flex items-center gap-1 ${assignedMember.color ? '' : 'bg-cyan-500/20 text-cyan-400 border-cyan-500/30'}`}
            style={assignedMember.color ? {
              backgroundColor: `${assignedMember.color}20`,
              color: assignedMember.color,
              borderColor: `${assignedMember.color}4D`,
            } : undefined}
          >
            <User className="w-3 h-3" />
            {assignedMember.name}
          </span>
        )}
        {assignedQueue && (
          <span className="px-2 py-0.5 rounded-md text-[10px] font-medium border flex items-center gap-1 bg-indigo-500/20 text-indigo-400 border-indigo-500/30">
            <Layers className="w-3 h-3" />
            {assignedQueue.name}
          </span>
        )}
        {chat.tags.map(tagKey => {
          // contacts.tags guarda o LABEL (ex: "Api oficial"), não a key
          // slugificada ("api_oficial") — comparar por t.key nunca batia,
          // e toda tag automática caía no azul genérico de fallback sem
          // cor/categoria/instrução de IA aplicadas. Comparação também
          // precisa ser case-insensitive: a mesma tag existe salva com
          // grafias diferentes (ex: "cliente" e "Cliente") em contatos
          // distintos.
          const tagDef = availableTags.find(t => t.label.toLowerCase() === tagKey.toLowerCase());
          return (
            <span
              key={tagKey}
              style={{
                backgroundColor: tagDef?.color ? `${tagDef.color}20` : 'rgba(59, 130, 246, 0.2)',
                borderColor: tagDef?.color || '#3b82f6',
              }}
              className="px-2 py-0.5 rounded-md text-[10px] font-medium border text-slate-200"
            >
              {tagDef?.label || tagKey}
            </span>
          );
        })}
      </>
    );
  };

  // Placeholders tipo "[imagem recebida]"/"[vídeo recebido]" (ver webhooks
  // whatsapp-webhook/meta-webhook-v2) não são legenda real — só a mídia sem
  // texto junto. Qualquer outro conteúdo em msg.content É a legenda que o
  // contato mandou junto da mídia e precisa aparecer, não só a mídia sozinha.
  const isPlaceholderCaption = (content: string) => /^\[.*\]$/.test(content.trim());

  const renderMessageContent = (msg: UIMessage) => {
    if (msg.type === MessageType.IMAGE) {
      const hasCaption = !!msg.content && !isPlaceholderCaption(msg.content);
      return (
        <div className="mb-1 group/img relative">
          <img
            src={msg.mediaUrl || msg.content}
            alt="Anexo"
            className="rounded-lg max-w-full h-auto max-h-72 object-cover border border-slate-700/50 shadow-lg"
            loading="lazy"
            onError={(e) => {
              (e.target as HTMLImageElement).src = 'https://placehold.co/300x200/1e293b/cbd5e1?text=Erro+Imagem';
            }}
          />
          {msg.mediaUrl && (
            <a
              href={msg.mediaUrl}
              download
              target="_blank"
              rel="noopener noreferrer"
              title="Salvar anexo"
              className="absolute top-2 right-2 p-1.5 rounded-full bg-black/50 text-white opacity-0 group-hover/img:opacity-100 transition-opacity hover:bg-black/70"
            >
              <Download className="w-3.5 h-3.5" />
            </a>
          )}
          {hasCaption && (
            <p className="mt-1.5 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{msg.content}</p>
          )}
        </div>
      );
    }

    if (msg.type === MessageType.AUDIO) {
      const isPlaying = playingAudioId === msg.id;
      const duration = audioDurations[msg.id] || 0;
      const progress = audioProgress[msg.id] || 0;
      
      const togglePlay = () => {
        const audio = audioRefs.current[msg.id];
        if (!audio) return;
        
        if (isPlaying) {
          audio.pause();
          setPlayingAudioId(null);
        } else {
          // Pause all other audios
          Object.values(audioRefs.current).forEach(a => a.pause());
          audio.play();
          setPlayingAudioId(msg.id);
        }
      };

      return (
        <div className="flex items-center gap-3 min-w-[220px] py-1">
          {/* Hidden audio element */}
          {msg.mediaUrl && (
            <audio
              ref={el => { if (el) audioRefs.current[msg.id] = el; }}
              src={msg.mediaUrl}
              onLoadedMetadata={(e) => {
                const audio = e.currentTarget;
                setAudioDurations(prev => ({ ...prev, [msg.id]: audio.duration }));
              }}
              onTimeUpdate={(e) => {
                const audio = e.currentTarget;
                setAudioProgress(prev => ({ ...prev, [msg.id]: audio.currentTime }));
              }}
              onEnded={() => setPlayingAudioId(null)}
            />
          )}
          
          {/* Play/Pause button */}
          <button 
            onClick={togglePlay}
            disabled={!msg.mediaUrl}
            className={`flex items-center justify-center w-9 h-9 rounded-full transition-all shadow-md ${
              msg.direction === MessageDirection.OUTGOING 
                ? 'bg-white text-cyan-600 hover:bg-cyan-50 disabled:opacity-50' 
                : 'bg-cyan-500 text-white hover:bg-cyan-400 disabled:opacity-50'
            }`}
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 ml-0.5 fill-current" />
            )}
          </button>
          
          {/* Progress bar and duration */}
          <div className="flex-1 flex flex-col gap-1 justify-center h-9">
            <div 
              className={`h-1.5 rounded-full overflow-hidden cursor-pointer ${
                msg.direction === MessageDirection.OUTGOING ? 'bg-white/30' : 'bg-slate-600'
              }`}
              onClick={(e) => {
                const audio = audioRefs.current[msg.id];
                if (!audio || !duration) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const percent = (e.clientX - rect.left) / rect.width;
                audio.currentTime = percent * duration;
              }}
            >
              <div 
                className={`h-full rounded-full transition-all ${
                  msg.direction === MessageDirection.OUTGOING ? 'bg-white' : 'bg-cyan-400'
                }`}
                style={{ width: `${duration ? (progress / duration) * 100 : 0}%` }}
              />
            </div>
            <span className={`text-[10px] font-medium ${
              msg.direction === MessageDirection.OUTGOING ? 'text-cyan-100' : 'text-slate-400'
            }`}>
              {formatAudioTime(progress)} / {formatAudioTime(duration)}
            </span>
          </div>

          {msg.mediaUrl && (
            <a
              href={msg.mediaUrl}
              download
              target="_blank"
              rel="noopener noreferrer"
              title="Salvar anexo"
              className={`shrink-0 ${msg.direction === MessageDirection.OUTGOING ? 'text-cyan-100 hover:text-slate-100' : 'text-slate-400 hover:text-slate-100'}`}
            >
              <Download className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      );
    }

    if (msg.type === MessageType.VIDEO) {
      const hasCaption = !!msg.content && !isPlaceholderCaption(msg.content);
      return msg.mediaUrl ? (
        <div className="mb-1">
          <video controls src={msg.mediaUrl} className="rounded-lg max-w-full max-h-72 border border-slate-700/50" />
          {hasCaption && (
            <p className="mt-1.5 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{msg.content}</p>
          )}
        </div>
      ) : (
        <p className="leading-relaxed whitespace-pre-wrap italic text-slate-400">Vídeo indisponível</p>
      );
    }

    if (msg.type === MessageType.DOCUMENT) {
      const isLikelyFileName = !!msg.content && msg.content.length < 80 && /\.[a-z0-9]{2,5}$/i.test(msg.content);
      return msg.mediaUrl ? (
        <a
          href={msg.mediaUrl}
          target="_blank"
          rel="noopener noreferrer"
          download
          className="flex items-center gap-3 min-w-[200px] hover:opacity-90 transition-opacity"
        >
          <div className="flex items-center justify-center w-9 h-9 rounded-full bg-white/10 shrink-0">
            <Download className="w-4 h-4" />
          </div>
          <span className="text-sm underline underline-offset-2 break-all">
            {isLikelyFileName ? msg.content : 'Abrir anexo'}
          </span>
        </a>
      ) : (
        <p className="leading-relaxed whitespace-pre-wrap italic text-slate-400 break-words">
          {isLikelyFileName ? msg.content : 'Anexo indisponível'}
        </p>
      );
    }

    if (msg.type === MessageType.TEXT && msg.content) {
      const shared = parseSharedContact(msg.content);
      if (shared) {
        return (
          <div className="flex items-center gap-3 min-w-[220px] py-1">
            <div className={`flex items-center justify-center w-9 h-9 rounded-full shrink-0 ${
              msg.direction === MessageDirection.OUTGOING ? 'bg-white/15' : 'bg-cyan-500/20'
            }`}>
              <UserPlus className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate">{shared.name}</p>
              {shared.phone && <p className="text-xs opacity-70">{shared.phone}</p>}
              {shared.phone && (() => {
                const normalizedDigits = shared.phone.replace(/\D/g, '');
                const phoneKey = normalizedDigits.startsWith('55') ? normalizedDigits : `55${normalizedDigits}`;
                const status = sharedContactStatus[phoneKey];
                const label = status === 'added'
                  ? '✓ Adicionado — iniciar conversa'
                  : status === 'exists'
                    ? 'Já cadastrado — iniciar conversa'
                    : 'Adicionar aos contatos e iniciar conversa';
                return (
                  <button
                    onClick={() => handleAddSharedContact(shared.name, shared.phone!)}
                    className={`mt-1 text-xs font-medium underline underline-offset-2 ${
                      msg.direction === MessageDirection.OUTGOING ? 'text-white' : 'text-cyan-400'
                    }`}
                  >
                    {label}
                  </button>
                );
              })()}
            </div>
          </div>
        );
      }
    }

    return <p className="leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{msg.content}</p>;
  };

  if (loading) {
    return (
      <div className="flex h-full bg-slate-950 items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-8 w-8 animate-spin text-cyan-500" />
          <p className="text-sm text-slate-500">Sincronizando conversas...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full bg-slate-950 rounded-tl-2xl overflow-hidden border-t border-l border-slate-800/50 shadow-2xl">
      
      {/* Left Sidebar: Chat List */}
      <div className={`${isMobile ? (selectedChatId ? 'hidden' : 'w-full') : 'w-80 lg:w-96'} border-r border-slate-800 flex flex-col bg-slate-900/50 backdrop-blur-md z-20 flex-shrink-0`}>
        {/* Search Header */}
        <div className="p-4 border-b border-slate-800/50 space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-lg font-bold text-slate-100">Chats Ativos</h2>
            <Button
              size="sm"
              onClick={handleOpenNewConversationModal}
              className="h-8 px-3 gap-1.5"
              title="Iniciar nova conversa"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">Novo</span>
            </Button>
          </div>
          
          {/* Search */}
          <div className="relative group">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500 group-focus-within:text-cyan-400 transition-colors" />
            <input 
              type="text" 
              placeholder="Buscar conversa..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-4 py-2.5 bg-slate-950/50 border border-slate-800 rounded-xl text-sm focus:ring-2 focus:ring-cyan-500/50 focus:border-cyan-500/50 outline-none text-slate-200 placeholder:text-slate-600 transition-all"
            />
          </div>

          {/* Abas principais: conversas com a IA vs. em atendimento humano */}
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => setStatusFilter('nina')}
              className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-all ${
                statusFilter === 'nina'
                  ? 'bg-violet-600/20 border-violet-500/50 text-violet-400'
                  : 'bg-slate-950/50 border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-700'
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
              Com a {sdrName}
              <span className="text-[10px] opacity-70">
                ({conversations.filter(c => c.status === 'nina').length})
              </span>
            </button>
            <button
              onClick={() => setStatusFilter('human')}
              className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-all ${
                statusFilter === 'human'
                  ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-400'
                  : 'bg-slate-950/50 border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-700'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              Atendendo
              <span className="text-[10px] opacity-70">
                ({conversations.filter(c => c.status === 'human' && !isHiddenInAttendingTab(c)).length})
              </span>
            </button>
          </div>

          {/* Filtros */}
          <div className="space-y-2">
            {/* Linha 1: Todas/Não lidas + Status */}
            <div className="flex items-center gap-2 flex-wrap">
              {/* Filtro por lidas/não lidas */}
              <div className="flex bg-slate-950/50 rounded-lg p-0.5 border border-slate-800">
                <button
                  onClick={() => setFilterType('all')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all ${
                    filterType === 'all' 
                      ? 'bg-cyan-600 text-white' 
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  Todas
                </button>
                <button
                  onClick={() => setFilterType('unread')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all flex items-center gap-1 ${
                    filterType === 'unread' 
                      ? 'bg-cyan-600 text-white' 
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  <Inbox className="w-3 h-3" />
                  Não lidas
                </button>
                <button
                  onClick={() => setFilterType(filterType === 'favorite' ? 'all' : 'favorite')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all flex items-center gap-1 ${
                    filterType === 'favorite'
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  <Star className="w-3 h-3" />
                  Favoritas
                </button>
              </div>

              {/* Filtro por status */}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-all ${
                      statusFilter !== 'all' 
                        ? statusFilter === 'nina' 
                          ? 'bg-violet-600/20 border-violet-500/50 text-violet-400'
                          : statusFilter === 'human'
                            ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-400'
                            : 'bg-amber-600/20 border-amber-500/50 text-amber-400'
                        : 'bg-slate-950/50 border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-700'
                    }`}
                  >
                    {statusFilter === 'nina' && <Bot className="w-3 h-3" />}
                    {statusFilter === 'human' && <User className="w-3 h-3" />}
                    {statusFilter === 'paused' && <Pause className="w-3 h-3" />}
                    {statusFilter === 'all' && <Filter className="w-3 h-3" />}
                    {statusFilter === 'all' ? 'Status' : statusFilter === 'nina' ? sdrName : statusFilter === 'human' ? 'Humano' : 'Pausado'}
                    {statusFilter !== 'all' && (
                      <X 
                        className="w-3 h-3 ml-1 hover:text-slate-100" 
                        onClick={(e) => {
                          e.stopPropagation();
                          setStatusFilter('all');
                        }}
                      />
                    )}
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-48 p-2 bg-slate-900 border-slate-700">
                  <div className="space-y-1">
                    <button
                      onClick={() => setStatusFilter('all')}
                      className={`w-full text-left px-3 py-2 text-sm rounded-md transition-colors ${
                        statusFilter === 'all' ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                      }`}
                    >
                      Todos os status
                    </button>
                    <button
                      onClick={() => setStatusFilter('nina')}
                      className={`w-full text-left px-3 py-2 text-sm rounded-md transition-colors flex items-center gap-2 ${
                        statusFilter === 'nina' ? 'bg-violet-600/20 text-violet-400' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                      }`}
                    >
                      <Bot className="w-4 h-4" />
                      {sdrName}
                    </button>
                    <button
                      onClick={() => setStatusFilter('human')}
                      className={`w-full text-left px-3 py-2 text-sm rounded-md transition-colors flex items-center gap-2 ${
                        statusFilter === 'human' ? 'bg-emerald-600/20 text-emerald-400' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                      }`}
                    >
                      <User className="w-4 h-4" />
                      Humano
                    </button>
                    <button
                      onClick={() => setStatusFilter('paused')}
                      className={`w-full text-left px-3 py-2 text-sm rounded-md transition-colors flex items-center gap-2 ${
                        statusFilter === 'paused' ? 'bg-amber-600/20 text-amber-400' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                      }`}
                    >
                      <Pause className="w-4 h-4" />
                      Pausado
                    </button>
                  </div>
                </PopoverContent>
              </Popover>
            </div>
            
            {/* Linha 2: Tag, Excluir Tags, Membro */}
            <div className="flex items-center gap-2 flex-wrap">
              {/* Filtro por tag (incluir) */}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-all ${
                      filterTag 
                        ? 'bg-violet-600/20 border-violet-500/50 text-violet-400' 
                        : 'bg-slate-950/50 border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-700'
                    }`}
                  >
                    <Tag className="w-3 h-3" />
                    {filterTag || 'Tag'}
                    {filterTag && (
                      <X 
                        className="w-3 h-3 ml-1 hover:text-slate-100" 
                        onClick={(e) => {
                          e.stopPropagation();
                          setFilterTag(null);
                        }}
                      />
                    )}
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-48 p-2 bg-slate-900 border-slate-700">
                  <div className="space-y-1">
                    <p className="text-xs text-slate-500 px-3 py-1 font-medium">Mostrar apenas com:</p>
                    <button
                      onClick={() => setFilterTag(null)}
                      className={`w-full text-left px-3 py-2 text-sm rounded-md transition-colors ${
                        !filterTag ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                      }`}
                    >
                      Todas as tags
                    </button>
                    {availableTags.filter(t => t.is_active).map(tag => (
                      <button
                        key={tag.key}
                        // chat.tags guarda o LABEL — filtrar por key nunca
                        // batia, esse filtro nunca mostrava resultado nenhum.
                        onClick={() => setFilterTag(tag.label)}
                        className={`w-full text-left px-3 py-2 text-sm rounded-md transition-colors flex items-center gap-2 ${
                          filterTag?.toLowerCase() === tag.label.toLowerCase() ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                        }`}
                      >
                        <span 
                          className="w-2.5 h-2.5 rounded-full" 
                          style={{ backgroundColor: tag.color }}
                        />
                        {tag.label}
                      </button>
                    ))}
                    {availableTags.filter(t => t.is_active).length === 0 && (
                      <p className="text-xs text-slate-500 text-center py-2">Nenhuma tag criada</p>
                    )}
                  </div>
                </PopoverContent>
              </Popover>
              
              {/* Filtro para excluir tags */}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-all ${
                      excludedTags.length > 0 
                        ? 'bg-red-600/20 border-red-500/50 text-red-400' 
                        : 'bg-slate-950/50 border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-700'
                    }`}
                  >
                    <X className="w-3 h-3" />
                    {excludedTags.length > 0 ? `Ocultar (${excludedTags.length})` : 'Ocultar tag'}
                    {excludedTags.length > 0 && (
                      <X 
                        className="w-3 h-3 ml-1 hover:text-slate-100" 
                        onClick={(e) => {
                          e.stopPropagation();
                          setExcludedTags([]);
                        }}
                      />
                    )}
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-56 p-2 bg-slate-900 border-slate-700">
                  <div className="space-y-1">
                    <p className="text-xs text-slate-500 px-3 py-1 font-medium">Ocultar conversas com:</p>
                    {availableTags.filter(t => t.is_active).map(tag => {
                      // chat.tags (contacts.tags) guarda o LABEL — usar a
                      // key aqui fazia esse filtro nunca excluir nada, já
                      // que a comparação na linha ~980 nunca batia.
                      const isExcluded = excludedTags.some(t => t.toLowerCase() === tag.label.toLowerCase());
                      return (
                        <button
                          key={tag.key}
                          onClick={() => {
                            if (isExcluded) {
                              setExcludedTags(prev => prev.filter(t => t.toLowerCase() !== tag.label.toLowerCase()));
                            } else {
                              setExcludedTags(prev => [...prev, tag.label]);
                            }
                          }}
                          className={`w-full text-left px-3 py-2 text-sm rounded-md transition-colors flex items-center gap-2 ${
                            isExcluded ? 'bg-red-600/20 text-red-400' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                          }`}
                        >
                          <span 
                            className="w-2.5 h-2.5 rounded-full" 
                            style={{ backgroundColor: tag.color }}
                          />
                          {tag.label}
                          {isExcluded && <Check className="w-3 h-3 ml-auto" />}
                        </button>
                      );
                    })}
                    {availableTags.filter(t => t.is_active).length === 0 && (
                      <p className="text-xs text-slate-500 text-center py-2">Nenhuma tag criada</p>
                    )}
                    {excludedTags.length > 0 && (
                      <button
                        onClick={() => setExcludedTags([])}
                        className="w-full text-left px-3 py-2 text-sm rounded-md transition-colors text-red-400 hover:bg-slate-800 mt-2 border-t border-slate-700 pt-2"
                      >
                        Limpar exclusões
                      </button>
                    )}
                  </div>
                </PopoverContent>
              </Popover>
              
              {/* Filtro por membro da equipe */}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-all ${
                      filterAssignedUser 
                        ? 'bg-blue-600/20 border-blue-500/50 text-blue-400' 
                        : 'bg-slate-950/50 border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-700'
                    }`}
                  >
                    <UserPlus className="w-3 h-3" />
                    {filterAssignedUser 
                      ? teamMembers.find(m => m.id === filterAssignedUser)?.name || 'Membro' 
                      : 'Atribuído a'}
                    {filterAssignedUser && (
                      <X 
                        className="w-3 h-3 ml-1 hover:text-slate-100" 
                        onClick={(e) => {
                          e.stopPropagation();
                          setFilterAssignedUser(null);
                        }}
                      />
                    )}
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-56 p-2 bg-slate-900 border-slate-700">
                  <div className="space-y-1">
                    <p className="text-xs text-slate-500 px-3 py-1 font-medium">Ver conversas de:</p>
                    <button
                      onClick={() => setFilterAssignedUser(null)}
                      className={`w-full text-left px-3 py-2 text-sm rounded-md transition-colors ${
                        !filterAssignedUser ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                      }`}
                    >
                      Todos os membros
                    </button>
                    {teamMembers.filter(m => m.status === 'active').map(member => (
                      <button
                        key={member.id}
                        onClick={() => setFilterAssignedUser(member.id)}
                        className={`w-full text-left px-3 py-2 text-sm rounded-md transition-colors flex items-center gap-2 ${
                          filterAssignedUser === member.id ? 'bg-blue-600/20 text-blue-400' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                        }`}
                      >
                        <img 
                          src={member.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(member.name)}&background=0ea5e9&color=fff`}
                          alt={member.name}
                          className="w-5 h-5 rounded-full"
                        />
                        {member.name}
                      </button>
                    ))}
                    {teamMembers.filter(m => m.status === 'active').length === 0 && (
                      <p className="text-xs text-slate-500 text-center py-2">Nenhum membro na equipe</p>
                    )}
                  </div>
                </PopoverContent>
              </Popover>

              {/* Filtro por fila de atendimento */}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-all ${
                      filterQueue
                        ? 'bg-cyan-600/20 border-cyan-500/50 text-cyan-400'
                        : 'bg-slate-950/50 border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-700'
                    }`}
                  >
                    <Layers className="w-3 h-3" />
                    {filterQueue ? queues.find(q => q.id === filterQueue)?.name || 'Fila' : 'Fila'}
                    {filterQueue && (
                      <X
                        className="w-3 h-3 ml-1 hover:text-slate-100"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFilterQueue(null);
                        }}
                      />
                    )}
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-56 p-2 bg-slate-900 border-slate-700">
                  <div className="space-y-1">
                    <p className="text-xs text-slate-500 px-3 py-1 font-medium">Ver conversas da fila:</p>
                    <button
                      onClick={() => setFilterQueue(null)}
                      className={`w-full text-left px-3 py-2 text-sm rounded-md transition-colors ${
                        !filterQueue ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                      }`}
                    >
                      Todas as filas
                    </button>
                    {queues.filter(q => q.is_active).map(queue => (
                      <button
                        key={queue.id}
                        onClick={() => setFilterQueue(queue.id)}
                        className={`w-full text-left px-3 py-2 text-sm rounded-md transition-colors flex items-center gap-2 ${
                          filterQueue === queue.id ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                        }`}
                      >
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: queue.color }} />
                        {queue.name}
                      </button>
                    ))}
                    {queues.filter(q => q.is_active).length === 0 && (
                      <p className="text-xs text-slate-500 text-center py-2">Nenhuma fila criada</p>
                    )}
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          </div>

          {/* Contador de resultados */}
          {(filterType !== 'all' || filterTag || statusFilter !== 'all' || excludedTags.length > 0 || filterAssignedUser || filterQueue || searchQuery) && (
            <p className="text-xs text-slate-500">
              {filteredConversations.length} conversa{filteredConversations.length !== 1 ? 's' : ''} encontrada{filteredConversations.length !== 1 ? 's' : ''}
            </p>
          )}
        </div>

        {/* Conversation List */}
        <div className="flex-1 overflow-y-auto custom-scrollbar">
          {filteredConversations.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-slate-500 p-8 text-center">
              <MessageSquare className="w-12 h-12 mb-4 opacity-50" />
              <p className="text-sm">Nenhuma conversa encontrada</p>
              <p className="text-xs mt-1 opacity-70">As conversas aparecerão aqui quando receberem mensagens</p>
            </div>
          ) : (
            filteredConversations.map((chat) => (
              <div 
                key={chat.id}
                onClick={() => setSelectedChatId(chat.id)}
                className={`flex items-center p-4 cursor-pointer transition-all duration-200 border-b border-slate-800/30 hover:bg-slate-800/50 ${
                  selectedChatId === chat.id 
                    ? 'bg-slate-800/80 border-l-2 border-l-cyan-500' 
                    : 'border-l-2 border-l-transparent'
                }`}
              >
                <div className="relative">
                  <div className="w-12 h-12 rounded-full p-0.5 bg-gradient-to-tr from-slate-700 to-slate-900">
                    <img 
                      src={chat.contactAvatar} 
                      alt={chat.contactName} 
                      className="w-full h-full rounded-full object-cover border border-slate-800" 
                    />
                  </div>
                  {chat.unreadCount > 0 ? (
                    <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-cyan-500 border-2 border-slate-900 rounded-full animate-pulse"></span>
                  ) : (
                    <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-slate-600 border-2 border-slate-900 rounded-full"></span>
                  )}
                </div>
                
                <div className="ml-3 flex-1 min-w-0">
                  <div className="flex justify-between items-baseline mb-1">
                    <h3 className={`text-sm font-semibold truncate flex items-center gap-1 ${selectedChatId === chat.id ? 'text-slate-100' : 'text-slate-300'}`}>
                      {chat.contactName}
                    </h3>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavorite(chat.id);
                        }}
                        title={chat.isFavorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
                        className="p-0.5"
                      >
                        <Star className={`w-3.5 h-3.5 ${chat.isFavorite ? 'fill-amber-400 text-amber-400' : 'text-slate-600 hover:text-amber-400'}`} />
                      </button>
                      {canSupervise && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setSpyConversationId(chat.id);
                            setSelectedChatId(chat.id);
                            logUserAction('espiar_conversa', 'conversation', chat.id);
                          }}
                          title="Espiar conversa (modo supervisão, sem participar)"
                          className="p-0.5"
                        >
                          <Eye className="w-3.5 h-3.5 text-slate-600 hover:text-cyan-400" />
                        </button>
                      )}
                      <span className="text-[10px] text-slate-500 font-medium">{chat.lastMessageTime}</span>
                    </div>
                  </div>
                  <p className="text-xs text-slate-500 truncate">
                    {chat.messages[chat.messages.length - 1]?.type === MessageType.IMAGE ? '📷 Imagem' :
                     chat.messages[chat.messages.length - 1]?.type === MessageType.AUDIO ? '🎵 Áudio' :
                     chat.messages[chat.messages.length - 1]?.type === MessageType.VIDEO ? '🎥 Vídeo' :
                     chat.messages[chat.messages.length - 1]?.type === MessageType.DOCUMENT ? '📄 Documento' :
                     chat.lastMessage || 'Sem mensagens'}
                  </p>
                  
                  <div className="flex flex-wrap items-center mt-2 gap-1.5">
                    {renderStatusBadge(chat)}
                    {renderApiSourceBadge(chat.apiSource, chat.connectionName)}
                    {renderAssignmentBadges(chat)}
                    {chat.unreadCount > 0 && (
                      <span className="ml-auto bg-gradient-to-r from-cyan-600 to-teal-600 text-white text-[10px] font-bold px-1.5 h-4 min-w-[1rem] flex items-center justify-center rounded-full shadow-lg shadow-cyan-500/20">
                        {chat.unreadCount}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Right Area: Chat Window & Profile */}
      {activeChat ? (
        <div className={`${isMobile && !selectedChatId ? 'hidden' : ''} flex-1 flex overflow-hidden bg-[rgb(var(--chat-wallpaper))]`}>
          {/* Main Chat Content */}
          <div className="flex-1 flex flex-col min-w-0 relative">
            <div className="absolute inset-0 opacity-[0.08] pointer-events-none chat-wallpaper-pattern"></div>

            {/* Chat Header */}
            <div className="min-h-16 py-2 px-4 md:px-6 flex flex-col gap-1.5 bg-slate-900/80 backdrop-blur-md border-b border-slate-800 z-10 shrink-0">
              <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {isMobile && (
                  <button
                    onClick={() => setSelectedChatId(null)}
                    className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-100 transition-colors"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                )}
                <div
                  className="flex items-center cursor-pointer hover:bg-slate-800/50 p-1.5 rounded-lg transition-colors pr-3 min-w-0"
                  onClick={() => !isMobile && setShowProfileInfo(!showProfileInfo)}
                >
                  <div className="relative shrink-0">
                    <img src={activeChat.contactAvatar} alt={activeChat.contactName} className="w-9 h-9 rounded-full ring-2 ring-slate-800" />
                    <span className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-emerald-500 border-2 border-slate-900 rounded-full"></span>
                  </div>
                  <div className="ml-3 min-w-0">
                    <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2 truncate">
                      {activeChat.contactName}
                      {activeChat.contactIsBlocked && (
                        <span
                          className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-red-500/10 border border-red-500/30 text-red-400 shrink-0"
                          title={activeChat.contactBlockedReason || undefined}
                        >
                          Bloqueado
                        </span>
                      )}
                    </h2>
                    <p className="text-xs text-cyan-500 font-medium truncate">{activeChat.contactPhone}</p>
                    {activeChat.protocolNumber && (
                      <p className="text-[10px] text-slate-500 font-mono truncate">Protocolo {activeChat.protocolNumber}</p>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {/* Status control buttons */}
                <Button
                  variant="ghost" 
                  size="icon" 
                  className={`hidden md:flex text-slate-400 hover:text-slate-100 ${activeChat.status === 'nina' ? 'bg-violet-500/20 text-violet-400' : ''}`}
                  onClick={() => handleStatusChange('nina')}
                  title={`Ativar ${sdrName} (IA)`}
                >
                  <Bot className="w-5 h-5" />
                </Button>
                <Button 
                  variant="ghost" 
                  size="icon" 
                  className={`hidden md:flex text-slate-400 hover:text-slate-100 ${activeChat.status === 'human' ? 'bg-emerald-500/20 text-emerald-400' : ''}`}
                  onClick={() => handleStatusChange('human')}
                  title="Assumir conversa"
                >
                  <User className="w-5 h-5" />
                </Button>
                <Button 
                  variant="ghost" 
                  size="icon" 
                  className={`hidden md:flex text-slate-400 hover:text-slate-100 ${activeChat.status === 'paused' ? 'bg-amber-500/20 text-amber-400' : ''}`}
                  onClick={() => handleStatusChange('paused')}
                  title="Pausar conversa"
                >
                  <Pause className="w-5 h-5" />
                </Button>
                <div className="h-6 w-px bg-slate-800 mx-1"></div>
                <Button
                  variant="ghost"
                  size="icon"
                  className={`hidden md:flex text-slate-400 hover:text-slate-100 ${showProfileInfo ? 'bg-slate-800 text-cyan-400' : ''}`}
                  onClick={() => setShowProfileInfo(!showProfileInfo)}
                  title="Ver Informações"
                >
                  <Info className="w-5 h-5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className={`hidden md:flex text-slate-400 hover:text-slate-100 ${showCopilot ? 'bg-purple-500/20 text-purple-400' : ''}`}
                  onClick={() => setShowCopilot(!showCopilot)}
                  title="Copiloto IA"
                >
                  <Brain className="w-5 h-5" />
                </Button>
                <div className="h-6 w-px bg-slate-800 mx-1"></div>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      title="Transferir conexão"
                      className="hidden md:flex text-slate-400 hover:text-slate-100"
                    >
                      <Repeat className="w-5 h-5" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-56 p-2 bg-slate-900 border-slate-700" align="end">
                    <p className="text-xs text-slate-500 px-2 pb-2">Transferir conversa para:</p>
                    <div className="space-y-1">
                      {activeConnections
                        .filter((c: any) => c.id !== activeChat.connectionId)
                        .map((c: any) => (
                          <button
                            key={c.id}
                            onClick={() => handleTransferConnection(c)}
                            className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-sm text-slate-300 hover:bg-slate-800 hover:text-slate-100 transition-colors text-left"
                          >
                            <span>{c.api_type === 'meta_official' ? '✅' : '🔧'}</span>
                            <span className="truncate">{c.name}</span>
                          </button>
                        ))}
                      {activeConnections.filter((c: any) => c.id !== activeChat.connectionId).length === 0 && (
                        <p className="text-xs text-slate-600 px-2 py-1.5">Nenhuma outra conexão ativa</p>
                      )}
                    </div>
                  </PopoverContent>
                </Popover>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      title="Transferir atendimento"
                      className="hidden md:flex text-slate-400 hover:text-slate-100"
                    >
                      <Users className="w-5 h-5" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-64 p-3 bg-slate-900 border-slate-700 space-y-3" align="end">
                    <div className="space-y-1">
                      <p className="text-xs text-slate-500">Transferir para atendente</p>
                      <select
                        value={activeChat.assignedUserId || ''}
                        onChange={(e) => handleTransferUser(e.target.value || null)}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-sm text-slate-300 focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 outline-none"
                      >
                        <option value="">Não atribuído</option>
                        {teamMembers.filter(m => m.status === 'active').map(member => (
                          <option key={member.id} value={member.id}>{member.name} ({member.role})</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <p className="text-xs text-slate-500">Transferir para fila</p>
                      <select
                        value={activeChat.queueId || ''}
                        onChange={(e) => handleTransferQueue(e.target.value || null)}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-sm text-slate-300 focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 outline-none"
                      >
                        <option value="">Sem fila</option>
                        {queues.filter(q => q.is_active).map(queue => (
                          <option key={queue.id} value={queue.id}>{queue.name}</option>
                        ))}
                      </select>
                    </div>
                  </PopoverContent>
                </Popover>
                <div className="h-6 w-px bg-slate-800 mx-1"></div>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      title="Mais opções"
                      className="text-slate-400 hover:text-slate-100"
                    >
                      <MoreVertical className="w-5 h-5" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    side="bottom"
                    align="end"
                    collisionPadding={8}
                    className="w-64 max-w-[calc(100vw-24px)] max-h-[70vh] overflow-y-auto p-2 bg-slate-900 border-slate-700 z-[100]"
                  >
                    <div className="space-y-1">
                      {isMobile && (
                        <>
                          <div className="px-2 py-1 text-[11px] font-medium text-slate-500">Status</div>
                          <div className="grid grid-cols-3 gap-1 pb-2">
                            <button
                              onClick={() => handleStatusChange('nina')}
                              className={`flex flex-col items-center gap-1 px-2 py-2 rounded-md text-xs ${activeChat.status === 'nina' ? 'bg-violet-500/20 text-violet-300' : 'text-slate-400 hover:bg-slate-800'}`}
                            >
                              <Bot className="w-4 h-4" />
                              {sdrName}
                            </button>
                            <button
                              onClick={() => handleStatusChange('human')}
                              className={`flex flex-col items-center gap-1 px-2 py-2 rounded-md text-xs ${activeChat.status === 'human' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:bg-slate-800'}`}
                            >
                              <User className="w-4 h-4" />
                              Humano
                            </button>
                            <button
                              onClick={() => handleStatusChange('paused')}
                              className={`flex flex-col items-center gap-1 px-2 py-2 rounded-md text-xs ${activeChat.status === 'paused' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400 hover:bg-slate-800'}`}
                            >
                              <Pause className="w-4 h-4" />
                              Pausado
                            </button>
                          </div>
                          <div className="h-px bg-slate-800 my-1"></div>
                        </>
                      )}
                      <button
                        onClick={() => handleExportConversation(activeChat)}
                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800 hover:text-slate-100 rounded-md transition-colors"
                      >
                        <Download className="w-4 h-4 text-cyan-400" />
                        Exportar Conversa
                      </button>
                      <button
                        onClick={() => setShowFinalizeDialog(true)}
                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800 hover:text-slate-100 rounded-md transition-colors"
                      >
                        <CheckCircle className="w-4 h-4 text-emerald-400" />
                        Finalizar Atendimento
                      </button>
                      <button
                        onClick={() => setShowDeleteDialog(true)}
                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-400 hover:bg-red-500/20 hover:text-red-300 rounded-md transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                        Excluir Conversa
                      </button>
                      <div className="h-px bg-slate-800 my-1"></div>
                      <button
                        onClick={handleToggleContactBlock}
                        className={`w-full flex items-center gap-2 px-3 py-2 text-sm rounded-md transition-colors ${
                          activeChat.contactIsBlocked
                            ? 'text-emerald-400 hover:bg-emerald-500/20 hover:text-emerald-300'
                            : 'text-red-400 hover:bg-red-500/20 hover:text-red-300'
                        }`}
                      >
                        {activeChat.contactIsBlocked ? <ShieldCheck className="w-4 h-4" /> : <Ban className="w-4 h-4" />}
                        {activeChat.contactIsBlocked ? 'Desbloquear Contato' : 'Bloquear Contato'}
                      </button>
                    </div>
                  </PopoverContent>
                </Popover>
              </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {renderStatusBadge(activeChat)}
                {!isMobile && renderApiSourceBadge(activeChat.apiSource, activeChat.connectionName)}
                {activeChat.apiSource === 'meta' && !windowLoading && (
                  <WindowStatusBadge
                    status={windowStatus}
                    hoursRemaining={hoursRemaining}
                    apiSource={activeChat.apiSource}
                  />
                )}
                {renderAssignmentBadges(activeChat)}
              </div>
            </div>

            {isSpyMode && (
              <div className="flex items-center justify-between gap-2 px-4 py-2 bg-cyan-950/60 border-b border-cyan-800/50 text-cyan-300 text-xs font-medium shrink-0">
                <span className="flex items-center gap-2">
                  <Eye className="w-3.5 h-3.5" />
                  Você está em modo supervisão — visualizando sem participar
                </span>
                <button
                  onClick={() => setSpyConversationId(null)}
                  className="text-cyan-300 hover:text-slate-100 underline"
                >
                  Sair da supervisão
                </button>
              </div>
            )}

            {/* Messages Area */}
            <div
              ref={messagesContainerRef}
              onScroll={() => {
                const container = messagesContainerRef.current;
                isAtBottomRef.current = container
                  ? container.scrollHeight - container.scrollTop - container.clientHeight <= 80
                  : true;
              }}
              className="flex-1 overflow-y-auto p-3 md:p-6 space-y-4 md:space-y-6 custom-scrollbar relative z-0 overscroll-contain"
            >
              {priorHistoryError && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-900/50 bg-rose-950/30 px-4 py-3 text-xs text-rose-300">
                  <span>Não foi possível carregar o histórico de conversas anteriores.</span>
                  <button
                    type="button"
                    onClick={() => refetchPriorHistory()}
                    className="shrink-0 underline hover:text-rose-100"
                  >
                    Tentar novamente
                  </button>
                </div>
              )}
              {priorHistorySessions.length > 0 && (
                <div>
                  <button
                    onClick={() => setShowPriorHistory(prev => !prev)}
                    className="w-full flex items-center justify-between gap-2 px-4 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/50 text-slate-400 hover:bg-slate-800 transition-colors text-xs font-medium"
                  >
                    <span className="flex items-center gap-2">
                      <History className="w-3.5 h-3.5" />
                      Histórico anterior · {priorHistorySessions.length} {priorHistorySessions.length === 1 ? 'conversa' : 'conversas'} · {priorHistoryMessageCount} {priorHistoryMessageCount === 1 ? 'mensagem' : 'mensagens'}
                    </span>
                    {showPriorHistory ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>

                  {showPriorHistory && (
                    <div className="mt-4 space-y-5">
                      {priorHistorySessions.map(session => (
                        <HistorySessionBlock key={session.conversationId} session={session} muted />
                      ))}
                      <div className="flex items-center gap-3 py-2">
                        <div className="flex-1 h-px bg-slate-800" />
                        <span className="text-[10px] text-slate-600 uppercase tracking-wider">Conversa atual</span>
                        <div className="flex-1 h-px bg-slate-800" />
                      </div>
                    </div>
                  )}
                </div>
              )}
              {hasConversationWeeksError && activeMessageWeeks.length > 0 && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-900/50 bg-amber-950/30 px-4 py-3 text-xs text-amber-300">
                  <span>Não foi possível atualizar o índice semanal; exibindo o histórico disponível.</span>
                  <button
                    type="button"
                    onClick={() => refetchConversationWeeks()}
                    className="shrink-0 underline hover:text-amber-100"
                  >
                    Tentar novamente
                  </button>
                </div>
              )}
              {activeMessageWeeks.length === 0 && isLoadingConversationWeeks ? (
                <div className="flex items-center justify-center h-full text-sm text-slate-500">
                  Carregando blocos semanais...
                </div>
              ) : activeMessageWeeks.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-slate-500">
                  {hasConversationWeeksError ? (
                    <>
                      <AlertCircle className="w-12 h-12 mb-3 opacity-40" />
                      <p className="text-sm">Não foi possível carregar as semanas da conversa</p>
                    </>
                  ) : (
                    <>
                      <MessageSquare className="w-16 h-16 mb-4 opacity-30" />
                      <p className="text-sm">Nenhuma mensagem ainda</p>
                      <p className="text-xs mt-1 opacity-70">Envie uma mensagem para iniciar a conversa</p>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-5">
                  {activeMessageWeeks.map((week) => (
                    <WeeklyMessageBlock
                      key={week.weekStart}
                      conversationId={activeChat.id}
                      week={week}
                      defaultOpen={isConversationWeekWithinLastSevenDays(week.weekStart)}
                      onReady={
                        week.weekStart === activeMessageWeeks[activeMessageWeeks.length - 1]?.weekStart
                          ? handleLatestWeekReady
                          : undefined
                      }
                      supplementalMessages={activeChat.messages.filter(
                        (message) => getConversationWeekStart(message.sentAt) === week.weekStart
                      )}
                    >
                      {(weekMessages) => weekMessages.map((msg, index) => {
                    const isOutgoing = msg.direction === MessageDirection.OUTGOING;
                    
                    // Date separator logic
                    let showDateSeparator = false;
                    let dateSeparatorLabel = '';
                    if (index === 0) {
                      showDateSeparator = true;
                      dateSeparatorLabel = formatDateSeparator(msg.sentAt);
                    } else {
                      const prevMsg = weekMessages[index - 1];
                      const prevDate = new Date(prevMsg.sentAt);
                      const currDate = new Date(msg.sentAt);
                      if (
                        prevDate.getFullYear() !== currDate.getFullYear() ||
                        prevDate.getMonth() !== currDate.getMonth() ||
                        prevDate.getDate() !== currDate.getDate()
                      ) {
                        showDateSeparator = true;
                        dateSeparatorLabel = formatDateSeparator(msg.sentAt);
                      }
                    }

                    return (
                      <div key={msg.id}>
                        {showDateSeparator && (
                          <div className="flex justify-center my-6">
                            <span className="px-4 py-1.5 bg-slate-800/80 border border-slate-700 text-slate-400 text-xs font-medium rounded-full shadow-sm backdrop-blur-sm">{dateSeparatorLabel}</span>
                          </div>
                        )}
                        {msg.isInternal ? (
                          <div className="flex justify-center group animate-in fade-in slide-in-from-bottom-2 duration-300">
                            <div className="flex flex-col max-w-[80%] items-center">
                              <div className="flex items-center gap-1.5 mb-1">
                                <Lock className="w-3 h-3 text-amber-400" />
                                <span className="text-[10px] text-amber-400/70 font-medium">
                                  Comentário interno{msg.senderName ? ` — ${msg.senderName}` : ''}
                                </span>
                              </div>
                              <div className="w-fit max-w-full px-4 py-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-100 text-sm leading-relaxed italic whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                                {msg.content}
                              </div>
                              <span className="text-[10px] text-slate-500 mt-1">{msg.timestamp}</span>
                            </div>
                          </div>
                        ) : (
                        <div className={`flex ${isOutgoing ? 'justify-end' : 'justify-start'} group animate-in fade-in slide-in-from-bottom-2 duration-300 min-w-0`}>
                          <div className={`flex flex-col max-w-[88%] md:max-w-[75%] min-w-0 ${isOutgoing ? 'items-end' : 'items-start'}`}>
                            <div
                              className={`w-fit max-w-full px-3 md:px-5 py-2.5 md:py-3 rounded-2xl shadow-md relative text-sm leading-relaxed min-w-0 break-words [overflow-wrap:anywhere] ${
                                isOutgoing
                                  ? msg.fromType === 'nina'
                                    ? 'bg-gradient-to-br from-violet-600 to-purple-700 text-white rounded-tr-sm shadow-violet-900/20'
                                    : 'bg-gradient-to-br from-cyan-600 to-teal-700 text-white rounded-tr-sm shadow-cyan-900/20'
                                  : 'bg-slate-800 text-slate-200 rounded-tl-sm border border-slate-700/50'
                              }`}
                            >
                              {msg.replyToId && (() => {
                                const repliedMsg = weekMessages.find(m => m.id === msg.replyToId)
                                  || activeChat.messages.find(m => m.id === msg.replyToId);
                                if (!repliedMsg) return null;
                                const repliedIsOutgoing = repliedMsg.direction === MessageDirection.OUTGOING;
                                return (
                                  <div className={`mb-2 pl-2 py-1 border-l-2 rounded-r-md text-xs ${isOutgoing ? 'border-white/40 bg-black/10 text-white/80' : 'border-cyan-500/50 bg-slate-900/40 text-slate-400'}`}>
                                    <p className="font-medium text-[11px] mb-0.5">
                                      {repliedIsOutgoing ? (repliedMsg.fromType === 'nina' ? sdrName : 'Você') : activeChat.contactName}
                                    </p>
                                    <p className="truncate">{repliedMsg.content || '📎 Anexo'}</p>
                                  </div>
                                );
                              })()}
                              {renderMessageContent(msg)}
                            </div>

                            <div className="flex items-center mt-1.5 gap-1.5 opacity-60 group-hover:opacity-100 transition-opacity px-1">
                              {isOutgoing && msg.fromType === 'nina' && (
                                <Bot className="w-3 h-3 text-violet-400" />
                              )}
                              {isOutgoing && msg.fromType === 'human' && (
                                msg.sentViaPhone ? (
                                  <span title="Enviada direto do celular (fora do sistema)">
                                    <Smartphone className="w-3 h-3 text-amber-400" />
                                  </span>
                                ) : (
                                  <User className="w-3 h-3 text-cyan-400" />
                                )
                              )}
                              <span className="text-[10px] text-slate-500 font-medium">{msg.timestamp}</span>
                              {isOutgoing && (
                                msg.status === 'failed' ? <span title="Falha no envio — não chegou ao WhatsApp"><AlertCircle className="w-3.5 h-3.5 text-red-500" /></span> :
                                msg.status === 'read' ? <span title="Lida"><CheckCheck className="w-3.5 h-3.5 text-cyan-500" /></span> :
                                msg.status === 'delivered' ? <span title="Entregue"><CheckCheck className="w-3.5 h-3.5 text-slate-500" /></span> :
                                <span title="Enviada ao provedor; aguardando confirmação de entrega"><Check className="w-3.5 h-3.5 text-slate-500" /></span>
                              )}
                              <Popover>
                                <PopoverTrigger asChild>
                                  <button className="text-slate-500 hover:text-slate-100" title="Mais opções">
                                    <MoreVertical className="w-3.5 h-3.5" />
                                  </button>
                                </PopoverTrigger>
                                <PopoverContent className="w-52 p-2 bg-slate-900 border-slate-700" align={isOutgoing ? 'end' : 'start'}>
                                  <div className="space-y-1">
                                    <button
                                      onClick={() => setMessageInfoFor(msg)}
                                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800 hover:text-slate-100 rounded-md transition-colors"
                                    >
                                      <Info className="w-4 h-4 text-slate-400" />
                                      Dados da mensagem
                                    </button>
                                    <button
                                      onClick={() => handleReplyToMessage(msg)}
                                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800 hover:text-slate-100 rounded-md transition-colors"
                                    >
                                      <Reply className="w-4 h-4 text-cyan-400" />
                                      Responder
                                    </button>
                                    {msg.content && (
                                      <button
                                        onClick={() => handleCopyMessage(msg)}
                                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800 hover:text-slate-100 rounded-md transition-colors"
                                      >
                                        <Copy className="w-4 h-4 text-slate-400" />
                                        Copiar
                                      </button>
                                    )}
                                    {msg.mediaUrl && (
                                      <a
                                        href={msg.mediaUrl}
                                        download
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800 hover:text-slate-100 rounded-md transition-colors"
                                      >
                                        <Download className="w-4 h-4 text-slate-400" />
                                        Salvar anexo
                                      </a>
                                    )}
                                    <div className="h-px bg-slate-800 my-1"></div>
                                    <button
                                      onClick={() => handleDeleteMessage(msg)}
                                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-400 hover:bg-red-500/20 hover:text-red-300 rounded-md transition-colors"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                      Apagar
                                    </button>
                                  </div>
                                </PopoverContent>
                              </Popover>
                            </div>
                          </div>
                        </div>
                        )}
                      </div>
                    );
                      })}
                    </WeeklyMessageBlock>
                  ))}
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Input Area OR Window Expired Alert OR Modo Supervisão */}
            {isSpyMode ? (
              <div className="p-4 border-t border-cyan-800/40 bg-cyan-950/40 text-center text-xs text-cyan-300">
                Modo supervisão ativo — envio de mensagens desabilitado nesta conversa.
              </div>
            ) : activeChat.contactIsBlocked ? (
              <div className="p-4 border-t border-red-900/40 bg-red-950/40 flex items-center justify-between gap-3 text-xs text-red-300">
                <span className="flex items-center gap-2">
                  <Ban className="w-3.5 h-3.5" />
                  Contato bloqueado — mensagens recebidas são ignoradas e o envio está desabilitado.
                </span>
                <button
                  onClick={handleToggleContactBlock}
                  className="text-red-300 hover:text-slate-100 underline shrink-0"
                >
                  Desbloquear
                </button>
              </div>
            ) : activeChat.apiSource === 'meta' && !canSendFreeMessage ? (
              <WindowExpiredAlert
                conversationId={activeChat.id}
                contactId={activeChat.contactId}
                connectionId={activeChat.connectionId}
                expiredAt={expiredAt}
                hoursSinceExpired={hoursSinceExpired}
                onTemplateSent={refetchWindow}
              />
            ) : (
              <div className={`p-2 md:p-4 border-t backdrop-blur-sm z-10 relative ${isInternalMode ? 'bg-amber-950/60 border-amber-800/40' : 'bg-slate-900/90 border-slate-800'}`}>
                {/* Reply preview strip */}
                {replyingTo && (
                  <div className="mb-2 flex items-center justify-between gap-2 pl-3 pr-2 py-2 border-l-2 border-cyan-500 bg-slate-800/60 rounded-r-lg">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-cyan-400">
                        Respondendo a {replyingTo.direction === MessageDirection.INCOMING ? activeChat.contactName : (replyingTo.fromType === 'nina' ? sdrName : 'Você')}
                      </p>
                      <p className="text-xs text-slate-400 truncate">{replyingTo.content || '📎 Anexo'}</p>
                    </div>
                    <button
                      onClick={() => setReplyingTo(null)}
                      className="p-1 rounded-full hover:bg-slate-700 text-slate-400 hover:text-slate-100 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Warning when window is about to expire */}
                {activeChat.apiSource === 'meta' && windowStatus === 'open' && hoursRemaining < 2 && !isInternalMode && (
                  <div className="mb-2 text-center">
                    <span className="text-xs text-amber-400 bg-amber-500/10 border border-amber-500/20 px-3 py-1 rounded-full">
                      ⏰ Janela expira em {Math.floor(hoursRemaining * 60)} minutos
                    </span>
                  </div>
                )}

                {isInternalMode && (
                  <div className="mb-2 flex items-center gap-1.5 text-xs text-amber-400">
                    <Lock className="w-3 h-3" />
                    <span>Modo comentário interno — não será enviado ao cliente</span>
                  </div>
                )}

                {/* Quick replies panel */}
                {showQuickRepliesPanel && filteredQuickReplies.length > 0 && (
                  <div className="absolute bottom-full left-4 right-4 mb-2 bg-slate-900 border border-slate-700 rounded-xl shadow-xl overflow-hidden z-50">
                    <div className="px-3 py-1.5 border-b border-slate-800 flex items-center gap-1.5 text-xs text-slate-400">
                      <Zap className="w-3 h-3" />
                      Respostas rápidas
                    </div>
                    {filteredQuickReplies.map((qr) => (
                      <button
                        key={qr.id}
                        onClick={() => { setInputText(expandQuickReply(qr.text)); setShowQuickRepliesPanel(false); textareaRef.current?.focus(); }}
                        className="w-full flex items-start gap-3 px-4 py-2.5 hover:bg-slate-800 transition-colors text-left"
                      >
                        <span className="text-xs bg-cyan-500/20 text-cyan-400 px-1.5 py-0.5 rounded font-mono shrink-0">/{qr.trigger}</span>
                        <span className="text-sm text-slate-300 truncate">{qr.text}</span>
                      </button>
                    ))}
                  </div>
                )}

                <form onSubmit={handleSendMessage} className="flex items-end gap-2 max-w-4xl mx-auto">
                  {isRecordingAudio ? (
                    <div className="flex-1 flex items-center gap-3 bg-slate-950 border border-red-500/40 rounded-2xl px-4 py-3">
                      <button type="button" onClick={cancelAudioRecording} className="text-slate-400 hover:text-red-400 shrink-0" title="Cancelar gravação">
                        <Trash2 className="w-5 h-5" />
                      </button>
                      <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
                      <span className="text-sm text-slate-300 font-mono shrink-0">{formatRecordingTime(recordingSeconds)}</span>
                      <span className="flex-1 text-xs text-slate-500 truncate">Gravando áudio...</span>
                      <button
                        type="button"
                        onClick={finishAudioRecording}
                        className="rounded-full w-10 h-10 flex items-center justify-center bg-cyan-500 hover:bg-cyan-400 text-white shrink-0 transition-colors"
                        title="Enviar áudio"
                      >
                        <Send className="w-4 h-4 ml-0.5" />
                      </button>
                    </div>
                  ) : (
                  <>
                  <div className="flex items-center gap-1">
                    {/* Emoji picker */}
                    <Popover open={showEmojiPicker} onOpenChange={setShowEmojiPicker}>
                      <PopoverTrigger asChild>
                        <Button type="button" variant="ghost" size="icon" title="Emojis" className="hidden sm:inline-flex text-slate-400 hover:text-slate-100 rounded-full">
                          <Smile className="w-5 h-5" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="p-0 border-none bg-transparent shadow-none w-auto" align="start" side="top">
                        <EmojiPicker onEmojiSelect={(emoji) => {
                          setInputText(prev => prev + emoji);
                          setShowEmojiPicker(false);
                          textareaRef.current?.focus();
                        }} />
                      </PopoverContent>
                    </Popover>

                    {/* File attachment */}
                    <input ref={fileInputRef} type="file" className="hidden" onChange={handleFileUpload} aria-label="Enviar arquivo" title="Enviar arquivo" />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      title="Enviar arquivo"
                      disabled={isUploadingFile}
                      onClick={() => fileInputRef.current?.click()}
                      className="text-slate-400 hover:text-slate-100 rounded-full"
                    >
                      {isUploadingFile ? <Loader2 className="w-5 h-5 animate-spin" /> : <Paperclip className="w-5 h-5" />}
                    </Button>

                    {/* Internal comment toggle */}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      title={isInternalMode ? 'Desativar comentário interno' : 'Comentário interno (não vai ao cliente)'}
                      onClick={() => setIsInternalMode(!isInternalMode)}
                      className={`rounded-full transition-colors ${isInternalMode ? 'bg-amber-500/20 text-amber-400' : 'text-slate-400 hover:text-amber-400'}`}
                    >
                      <Lock className="w-5 h-5" />
                    </Button>

                    {/* Signature toggle */}
                    {!isInternalMode && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        title={signatureEnabled ? 'Remover assinatura' : 'Adicionar assinatura'}
                        onClick={() => setSignatureEnabled(!signatureEnabled)}
                        className={`hidden sm:inline-flex rounded-full transition-colors ${signatureEnabled ? 'bg-cyan-500/20 text-cyan-400' : 'text-slate-400 hover:text-cyan-400'}`}
                      >
                        <PenLine className="w-5 h-5" />
                      </Button>
                    )}
                  </div>

                  <div className={`flex-1 rounded-2xl border transition-all shadow-inner ${
                    isInternalMode
                      ? 'bg-amber-950/40 border-amber-700/40 focus-within:ring-2 focus-within:ring-amber-500/30'
                      : 'bg-slate-950 border-slate-800 focus-within:ring-2 focus-within:ring-cyan-500/30 focus-within:border-cyan-500/50'
                  }`}>
                    <textarea
                      ref={textareaRef}
                      value={inputText}
                      onChange={handleInputChange}
                      onPaste={handlePasteAttachment}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') { setShowQuickRepliesPanel(false); return; }
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSendMessage();
                        }
                      }}
                      placeholder={
                        isInternalMode
                          ? 'Comentário interno (visível apenas para a equipe)...'
                          : activeChat.status === 'nina'
                            ? `${sdrName} está respondendo automaticamente...`
                            : 'Digite sua mensagem ou / para respostas rápidas...'
                      }
                      className={`w-full bg-transparent border-none p-3.5 max-h-32 min-h-[48px] text-sm focus:ring-0 resize-none outline-none ${
                        isInternalMode ? 'text-amber-100 placeholder:text-amber-800' : 'text-slate-200 placeholder:text-slate-600'
                      }`}
                      rows={1}
                    />
                    {signatureEnabled && signatureName && !isInternalMode && (
                      <div className="px-3.5 pb-2 text-xs text-slate-500 border-t border-slate-800/50 pt-1.5">
                        {signatureName}:
                      </div>
                    )}
                  </div>

                  {!isInternalMode && !inputText.trim() ? (
                    <Button
                      type="button"
                      disabled={isSendingAudio}
                      onClick={startAudioRecording}
                      title="Gravar áudio"
                      className="rounded-full w-12 h-12 p-0 shrink-0 bg-transparent hover:bg-slate-800 text-slate-400 hover:text-slate-100 shadow-none"
                    >
                      {isSendingAudio ? <Loader2 className="w-5 h-5 animate-spin" /> : <Mic className="w-5 h-5" />}
                    </Button>
                  ) : (
                    <Button
                      type="submit"
                      disabled={!inputText.trim()}
                      className={`rounded-full w-12 h-12 p-0 transition-all shrink-0 ${
                        isInternalMode
                          ? 'bg-amber-600 hover:bg-amber-500 shadow-lg shadow-amber-900/30'
                          : inputText.trim()
                            ? 'shadow-lg shadow-cyan-500/20 hover:scale-105 active:scale-95'
                            : 'opacity-50 cursor-not-allowed'
                      }`}
                    >
                      {isInternalMode ? <Lock className="w-4 h-4" /> : <Send className="w-5 h-5 ml-0.5" />}
                    </Button>
                  )}
                  </>
                  )}
                </form>
              </div>
            )}
          </div>

          {!isMobile && showCopilot && (
            <div className="w-72 border-l border-slate-800 flex-shrink-0 flex flex-col overflow-hidden bg-slate-900/95">
              <AiCopilotPanel
                messages={activeChat.messages}
                contactName={activeChat.contactName}
                onUseReply={(reply) => {
                  setInputText(reply);
                  setIsInternalMode(false);
                  textareaRef.current?.focus();
                }}
              />
            </div>
          )}

          {!isMobile && <div
            className={`${showProfileInfo ? 'w-80 border-l border-slate-800 opacity-100' : 'w-0 opacity-0 border-none'} transition-all duration-300 ease-in-out bg-slate-900/95 flex-shrink-0 flex flex-col overflow-hidden`}
          >
            <div className="w-80 h-full flex flex-col">
              {/* Header */}
              <div className="h-16 flex items-center justify-between px-6 border-b border-slate-800 flex-shrink-0">
                <span className="font-semibold text-slate-100">
                  {isEditingContact ? 'Editando Contato' : 'Informações do Lead'}
                </span>
                <div className="flex items-center gap-0.5">
                  {isEditingContact ? (
                    <>
                      <button
                        onClick={handleSaveContact}
                        disabled={isSavingContact}
                        className="p-1.5 rounded-lg hover:bg-green-800/40 text-green-400 hover:text-green-300 transition-colors"
                        title="Salvar contato"
                      >
                        {isSavingContact ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                      </button>
                      <button
                        onClick={() => setIsEditingContact(false)}
                        className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-100 transition-colors"
                        title="Cancelar edição"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={handleStartEditContact}
                        className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-100 transition-colors"
                        title="Editar contato"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setShowPipelineDrawer(true)}
                        className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-cyan-400 transition-colors"
                        title="Ver no Pipeline"
                      >
                        <KanbanSquare className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setShowProfileInfo(false)}
                        className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-100 transition-colors"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Content */}
              <div className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-8">
                {/* Identity */}
                <div className="flex flex-col items-center text-center">
                  <div className="w-24 h-24 rounded-full p-1 bg-gradient-to-tr from-cyan-500 to-teal-600 shadow-xl mb-4">
                    <img src={activeChat.contactAvatar} alt={activeChat.contactName} className="w-full h-full rounded-full object-cover border-2 border-slate-900" />
                  </div>
                  <h3 className="text-xl font-bold text-slate-100 mb-1">
                    {contactOverrides[activeChat.contactId]?.name ?? activeChat.contactName}
                  </h3>
                  <p className="text-sm text-slate-400 mb-4">
                    {activeChat.clientMemory.lead_profile.lead_stage === 'new' ? 'Novo Lead' :
                     activeChat.clientMemory.lead_profile.lead_stage === 'qualified' ? 'Lead Qualificado' :
                     activeChat.clientMemory.lead_profile.lead_stage}
                  </p>
                </div>

                {/* Details List */}
                <div className="space-y-4">
                  <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">Dados de Contato</h4>

                  {isEditingContact ? (
                    /* ── Edit mode ── */
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <label className="text-xs text-slate-500">Nome</label>
                        <input
                          type="text"
                          value={editContactName}
                          onChange={(e) => setEditContactName(e.target.value)}
                          className="w-full bg-slate-950/50 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-200 focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 outline-none"
                          placeholder="Nome do contato"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs text-slate-500">Email</label>
                        <input
                          type="email"
                          value={editContactEmail}
                          onChange={(e) => setEditContactEmail(e.target.value)}
                          className="w-full bg-slate-950/50 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-200 focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 outline-none"
                          placeholder="email@exemplo.com"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs text-slate-500">Empresa</label>
                        <input
                          type="text"
                          value={editContactCompany}
                          onChange={(e) => setEditContactCompany(e.target.value)}
                          className="w-full bg-slate-950/50 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-200 focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 outline-none"
                          placeholder="Nome da empresa"
                        />
                      </div>
                      <div className="flex items-center gap-3 text-sm pt-1">
                        <div className="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center flex-shrink-0 text-slate-400">
                          <Phone className="w-4 h-4" />
                        </div>
                        <div className="flex flex-col">
                          <span className="text-xs text-slate-500">Telefone (não editável)</span>
                          <span className="text-slate-400">{activeChat.contactPhone}</span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    /* ── View mode ── */
                    <>
                      <div className="flex items-center gap-3 text-sm">
                        <div className="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center flex-shrink-0 text-slate-400">
                          <Phone className="w-4 h-4" />
                        </div>
                        <div className="flex flex-col">
                          <span className="text-xs text-slate-500">Telefone</span>
                          <span className="text-slate-200 font-medium">{activeChat.contactPhone}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-sm">
                        <div className="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center flex-shrink-0 text-slate-400">
                          <Mail className="w-4 h-4" />
                        </div>
                        <div className="flex flex-col">
                          <span className="text-xs text-slate-500">Email</span>
                          <span className="text-slate-200 font-medium">
                            {contactOverrides[activeChat.contactId]?.email || activeChat.contactEmail || (
                              <span className="text-slate-500 italic">Não informado</span>
                            )}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-sm">
                        <div className="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center flex-shrink-0 text-slate-400">
                          <User className="w-4 h-4" />
                        </div>
                        <div className="flex flex-col">
                          <span className="text-xs text-slate-500">Empresa</span>
                          <span className="text-slate-200 font-medium">
                            {contactOverrides[activeChat.contactId]?.oficina || (
                              <span className="text-slate-500 italic">Não informado</span>
                            )}
                          </span>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                <div className="h-px bg-slate-800/50 w-full"></div>

                {/* AI Memory Section */}
                <div className="space-y-4">
                  <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
                    <Brain className="w-4 h-4" />
                    Memória do(a) {sdrName}
                  </h4>
                  
                  {activeChat.clientMemory.lead_profile.interests.length > 0 && (
                    <div className="p-3 rounded-lg bg-slate-800/50 border border-slate-700/50">
                      <span className="text-xs text-slate-400">Interesses</span>
                      <p className="text-sm text-slate-200 mt-1">
                        {activeChat.clientMemory.lead_profile.interests.join(', ')}
                      </p>
                    </div>
                  )}

                  {activeChat.clientMemory.sales_intelligence.pain_points.length > 0 && (
                    <div className="p-3 rounded-lg bg-slate-800/50 border border-slate-700/50">
                      <span className="text-xs text-slate-400">Dores Identificadas</span>
                      <p className="text-sm text-slate-200 mt-1">
                        {activeChat.clientMemory.sales_intelligence.pain_points.join(', ')}
                      </p>
                    </div>
                  )}

                  <div className="p-3 rounded-lg bg-slate-800/50 border border-slate-700/50">
                    <span className="text-xs text-slate-400">Próxima Ação Sugerida</span>
                    <p className="text-sm text-slate-200 mt-1">
                      {activeChat.clientMemory.sales_intelligence.next_best_action === 'qualify' ? 'Qualificar lead' :
                       activeChat.clientMemory.sales_intelligence.next_best_action === 'demo' ? 'Agendar demonstração' :
                       activeChat.clientMemory.sales_intelligence.next_best_action}
                    </p>
                  </div>

                  <div className="text-xs text-slate-500 text-center">
                    Total de conversas: {activeChat.clientMemory.interaction_summary.total_conversations}
                  </div>
                </div>

                <div className="h-px bg-slate-800/50 w-full"></div>

                <VoiceCallsPanel contactId={activeChat.contactId} />

                <div className="h-px bg-slate-800/50 w-full"></div>

                {/* Assigned User */}
                <div className="space-y-3">
                  <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
                    <User className="w-4 h-4" />
                    Responsável
                  </h4>
                  <select
                    value={activeChat.assignedUserId || ''}
                    onChange={(e) => handleTransferUser(e.target.value || null)}
                    className="w-full bg-slate-950/50 border border-slate-800 rounded-lg p-3 text-sm text-slate-300 focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 outline-none transition-all"
                  >
                    <option value="">Não atribuído</option>
                    {teamMembers.map(member => (
                      <option key={member.id} value={member.id}>
                        {member.name} ({member.role})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="h-px bg-slate-800/50 w-full"></div>

                {/* Queue / Fila */}
                <div className="space-y-3">
                  <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
                    <Layers className="w-4 h-4" />
                    Fila
                  </h4>
                  <select
                    value={activeChat.queueId || ''}
                    onChange={(e) => assignQueue(activeChat.id, e.target.value || null)}
                    className="w-full bg-slate-950/50 border border-slate-800 rounded-lg p-3 text-sm text-slate-300 focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 outline-none transition-all"
                  >
                    <option value="">Sem fila</option>
                    {queues.filter(q => q.is_active).map(queue => (
                      <option key={queue.id} value={queue.id}>{queue.name}</option>
                    ))}
                  </select>
                </div>

                <div className="h-px bg-slate-800/50 w-full"></div>

                {/* Tags */}
                <div className="space-y-3">
                  <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center justify-between">
                    Tags
                    <Popover open={isTagSelectorOpen} onOpenChange={setIsTagSelectorOpen}>
                      <PopoverTrigger asChild>
                        <button className="text-cyan-500 hover:text-cyan-400 transition-colors">
                          <Plus className="w-4 h-4" />
                        </button>
                      </PopoverTrigger>
                      <PopoverContent className="w-72 p-0 bg-slate-900 border-slate-700" align="end">
                        <TagSelector 
                          availableTags={availableTags}
                          selectedTags={activeChat.tags || []}
                          onToggleTag={handleToggleTag}
                          onCreateTag={handleCreateTag}
                        />
                      </PopoverContent>
                    </Popover>
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {activeChat.tags && activeChat.tags.length > 0 ? (
                      activeChat.tags.map(tagKey => {
                        // Mesmo motivo do chip na lista de conversas (ver
                        // comentário acima) — comparar por label, não key,
                        // e sem diferenciar maiúsculas/minúsculas.
                        const tagDef = availableTags.find(t => t.label.toLowerCase() === tagKey.toLowerCase());
                        return (
                          <span 
                            key={tagKey}
                            style={{ 
                              backgroundColor: tagDef?.color ? `${tagDef.color}20` : 'rgba(59, 130, 246, 0.2)',
                              borderColor: tagDef?.color || '#3b82f6'
                            }}
                            className="px-2.5 py-1 rounded-md border text-xs font-medium flex items-center gap-1.5 group hover:brightness-110 transition-all"
                          >
                            <span className="text-slate-200">{tagDef?.label || tagKey}</span>
                            <button
                              onClick={() => handleToggleTag(tagKey)}
                              className="opacity-0 group-hover:opacity-100 transition-opacity"
                            >
                              <X className="w-3 h-3 text-slate-400 hover:text-slate-200" />
                            </button>
                          </span>
                        );
                      })
                    ) : (
                      <p className="text-xs text-slate-500 italic">Nenhuma tag adicionada</p>
                    )}
                  </div>
                </div>

                {/* Notes Area */}
                <div className="space-y-3">
                  <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
                    Notas Internas
                    {isSavingNotes && <Loader2 className="w-3 h-3 animate-spin text-cyan-500" />}
                  </h4>
                  <textarea 
                    className="w-full bg-slate-950/50 border border-slate-800 rounded-lg p-3 text-sm text-slate-300 placeholder:text-slate-600 focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 outline-none resize-none transition-all"
                    rows={4}
                    placeholder="Adicione observações sobre este lead..."
                    value={notesValue}
                    onChange={(e) => setNotesValue(e.target.value)}
                    onBlur={handleNotesBlur}
                  />
                </div>
              </div>
            </div>
          </div>}

        </div>
      ) : !isMobile ? (
        <div className="flex-1 flex flex-col items-center justify-center bg-[rgb(var(--chat-wallpaper))] relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-b from-slate-900/20 to-transparent"></div>
          <div className="relative z-10 flex flex-col items-center p-8 text-center max-w-md">
            <div className="w-24 h-24 bg-slate-900 rounded-full flex items-center justify-center mb-6 shadow-2xl border border-slate-800 relative group">
              <div className="absolute inset-0 bg-cyan-500/20 rounded-full blur-xl group-hover:bg-cyan-500/30 transition-all duration-1000"></div>
              <MessageSquare className="w-10 h-10 text-cyan-500" />
            </div>
            <h2 className="text-2xl font-bold text-slate-100 mb-2">{companyName} Workspace</h2>
            <p className="text-slate-400 text-sm leading-relaxed">
              {conversations.length === 0 
                ? 'Aguardando novas conversas. Configure o webhook do WhatsApp para começar a receber mensagens.'
                : 'Selecione uma conversa ao lado para iniciar o atendimento inteligente.'}
            </p>
            <div className="mt-8 flex gap-3 text-xs text-slate-500 font-mono bg-slate-900/50 px-4 py-2 rounded-lg border border-slate-800/50">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                {sdrName} Online
              </span>
              <span className="w-px h-4 bg-slate-800"></span>
              <span>{conversations.length} conversas</span>
            </div>
          </div>
        </div>
      ) : null}

      {/* Finalize Confirmation Dialog */}
      <AlertDialog open={showFinalizeDialog} onOpenChange={setShowFinalizeDialog}>
        <AlertDialogContent className="bg-slate-900 border-slate-700">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-slate-100">Finalizar Atendimento</AlertDialogTitle>
            <AlertDialogDescription className="text-slate-400">
              Tem certeza que deseja finalizar este atendimento? A conversa será arquivada e não aparecerá mais na lista de chats ativos.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel 
              className="bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700"
              disabled={isProcessingAction}
            >
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleFinalizeConversation}
              disabled={isProcessingAction}
              className="bg-emerald-600 hover:bg-emerald-500"
            >
              {isProcessingAction ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <CheckCircle className="w-4 h-4 mr-2" />}
              Finalizar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent className="bg-slate-900 border-slate-700">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-slate-100">Excluir Conversa</AlertDialogTitle>
            <AlertDialogDescription className="text-slate-400">
              <span className="text-red-400 font-semibold">Atenção!</span> Esta ação é irreversível. Todas as mensagens desta conversa serão permanentemente excluídas.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel 
              className="bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700"
              disabled={isProcessingAction}
            >
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteConversation}
              disabled={isProcessingAction}
              className="bg-red-600 hover:bg-red-500"
            >
              {isProcessingAction ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Trash2 className="w-4 h-4 mr-2" />}
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Message Info Dialog */}
      <Dialog open={!!messageInfoFor} onOpenChange={(open) => !open && setMessageInfoFor(null)}>
        <DialogContent className="bg-slate-900 border-slate-700 max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-slate-100 flex items-center gap-2">
              <Info className="w-5 h-5 text-cyan-400" />
              Dados da mensagem
            </DialogTitle>
          </DialogHeader>
          {messageInfoFor && (
            <div className="space-y-2 text-sm">
              <div className="flex justify-between border-b border-slate-800 pb-2">
                <span className="text-slate-500">Enviado em</span>
                <span className="text-slate-200">{new Date(messageInfoFor.sentAt).toLocaleString('pt-BR')}</span>
              </div>
              <div className="flex justify-between border-b border-slate-800 pb-2">
                <span className="text-slate-500">Status</span>
                <span className={messageInfoFor.status === 'failed' ? 'text-red-400' : 'text-slate-200'}>
                  {messageInfoFor.status === 'read' ? 'Lida'
                    : messageInfoFor.status === 'delivered' ? 'Entregue'
                    : messageInfoFor.status === 'failed' ? 'Falhou — não chegou ao WhatsApp'
                    : 'Enviada ao provedor — aguardando confirmação de entrega'}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800 pb-2">
                <span className="text-slate-500">Remetente</span>
                <span className="text-slate-200">
                  {messageInfoFor.direction === MessageDirection.INCOMING
                    ? 'Cliente'
                    : messageInfoFor.fromType === 'nina' ? sdrName : (messageInfoFor.senderName || 'Atendente')}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800 pb-2">
                <span className="text-slate-500">Fonte</span>
                <span className="text-slate-200">{messageInfoFor.apiSource === 'meta' ? 'Meta' : 'Evolution'}</span>
              </div>
              {messageInfoFor.whatsappMessageId && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 shrink-0">ID WhatsApp</span>
                  <span className="text-slate-400 text-xs font-mono truncate">{messageInfoFor.whatsappMessageId}</span>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* New Conversation Modal */}
      <Dialog open={showNewConversationModal} onOpenChange={(open) => {
        setShowNewConversationModal(open);
        if (!open) {
          setSelectedTemplateId('');
          setSelectedConnectionId('');
          setSelectedQueueId('');
          setPrefillContactName(null);
          setPrefillContactPhone('');
          setPendingSharedContactKey(null);
        }
      }}>
        <DialogContent className="bg-slate-900 border-slate-700 max-w-lg max-h-[90vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="text-slate-100 flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-cyan-400" />
              Nova Conversa
            </DialogTitle>
            <DialogDescription className="text-slate-400">
              {newContactMode
                ? 'Crie um novo contato e inicie a conversa'
                : selectedContactForConv 
                  ? `Configurar conversa com ${selectedContactForConv.name || selectedContactForConv.phone_number}`
                  : 'Selecione um contato existente ou crie um novo'}
            </DialogDescription>
          </DialogHeader>
          
          <div className="space-y-4 overflow-y-auto flex-1">
            {newContactMode ? (
              <InlineCreateContact
                onContactCreated={handleInlineContactCreated}
                onCancel={() => setNewContactMode(false)}
                initialName={prefillContactName}
                initialPhone={prefillContactPhone}
              />
            ) : !selectedContactForConv ? (
              <>
                {/* Botão criar novo contato */}
                <button
                  onClick={() => setNewContactMode(true)}
                  className="w-full flex items-center gap-3 p-3 rounded-lg border-2 border-dashed border-slate-700 hover:border-cyan-500/50 hover:bg-cyan-500/5 transition-all text-left group"
                >
                  <div className="w-10 h-10 rounded-full bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center flex-shrink-0">
                    <Plus className="w-5 h-5 text-cyan-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-cyan-400 group-hover:text-cyan-300 transition-colors">
                      Criar Novo Contato
                    </p>
                    <p className="text-xs text-slate-500">Adicionar contato e iniciar conversa</p>
                  </div>
                </button>

                <div className="relative flex items-center gap-3">
                  <div className="flex-1 h-px bg-slate-800" />
                  <span className="text-[11px] text-slate-500 font-medium">ou selecione existente</span>
                  <div className="flex-1 h-px bg-slate-800" />
                </div>
                {/* Busca de contatos */}
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                  <Input
                    placeholder="Buscar por nome ou telefone..."
                    value={contactSearchQuery}
                    onChange={(e) => setContactSearchQuery(e.target.value)}
                    className="pl-9 bg-slate-800 border-slate-700 text-slate-200 placeholder:text-slate-500"
                  />
                </div>

                {/* Lista de contatos */}
                <div className="max-h-64 overflow-y-auto space-y-1 border border-slate-800 rounded-lg p-2 bg-slate-950/50">
                  {contactsList.length === 0 ? (
                    <div className="text-center py-8 text-slate-500">
                      <Phone className="w-8 h-8 mx-auto mb-2 opacity-50" />
                      <p className="text-sm">Nenhum contato encontrado</p>
                    </div>
                  ) : (
                    contactsList.map((contact) => (
                      <button
                        key={contact.id}
                        onClick={() => handleSelectContactForConv(contact)}
                        className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-slate-800 transition-colors text-left group"
                      >
                        <div className="w-10 h-10 rounded-full bg-gradient-to-br from-slate-700 to-slate-800 border border-slate-700 flex items-center justify-center text-xs font-bold text-cyan-400 flex-shrink-0">
                          {(contact.name || contact.phone_number).substring(0, 2).toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-slate-200 group-hover:text-cyan-400 transition-colors truncate">
                            {contact.name || 'Sem nome'}
                          </p>
                          <p className="text-xs text-slate-500 font-mono">{contact.phone_number}</p>
                        </div>
                        <MessageSquare className="w-4 h-4 text-slate-600 group-hover:text-cyan-400 transition-colors flex-shrink-0" />
                      </button>
                    ))
                  )}
                </div>
              </>
            ) : (
              <>
                {/* Contato selecionado */}
                <div className="flex items-center gap-3 p-3 rounded-lg bg-slate-800/50 border border-slate-700">
                  <div className="w-12 h-12 rounded-full bg-gradient-to-br from-cyan-600 to-teal-600 flex items-center justify-center text-sm font-bold text-white flex-shrink-0">
                    {(selectedContactForConv.name || selectedContactForConv.phone_number).substring(0, 2).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-slate-100 truncate">
                      {selectedContactForConv.name || 'Sem nome'}
                    </p>
                    <p className="text-sm text-slate-400 font-mono">{selectedContactForConv.phone_number}</p>
                  </div>
                  <Button 
                    variant="ghost" 
                    size="sm"
                    onClick={() => setSelectedContactForConv(null)}
                    className="text-slate-400 hover:text-slate-100"
                  >
                    Trocar
                  </Button>
                </div>

                {/* Seleção de API */}
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-300">Conexão de Envio</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => { setSelectedApiSource('evolution'); setSelectedConnectionId(''); }}
                      className={`p-3 rounded-lg border-2 transition-all flex flex-col items-center gap-2 ${
                        selectedApiSource === 'evolution'
                          ? 'border-emerald-500 bg-emerald-500/10'
                          : 'border-slate-700 hover:border-slate-600 bg-slate-800/50'
                      }`}
                    >
                      <div className={`w-3 h-3 rounded-full ${selectedApiSource === 'evolution' ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                      <span className={`text-sm font-medium ${selectedApiSource === 'evolution' ? 'text-emerald-400' : 'text-slate-400'}`}>
                        Evolution API
                      </span>
                    </button>
                    <button
                      onClick={() => { setSelectedApiSource('meta'); setSelectedConnectionId(''); }}
                      className={`p-3 rounded-lg border-2 transition-all flex flex-col items-center gap-2 ${
                        selectedApiSource === 'meta'
                          ? 'border-blue-500 bg-blue-500/10'
                          : 'border-slate-700 hover:border-slate-600 bg-slate-800/50'
                      }`}
                    >
                      <div className={`w-3 h-3 rounded-full ${selectedApiSource === 'meta' ? 'bg-blue-400' : 'bg-slate-600'}`} />
                      <span className={`text-sm font-medium ${selectedApiSource === 'meta' ? 'text-blue-400' : 'text-slate-400'}`}>
                        Meta API
                      </span>
                    </button>
                  </div>
                </div>

                {/* Seletor de template (Meta API) */}
                {selectedApiSource === 'meta' && (
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-300">Template de abertura *</label>
                    {approvedMetaTemplates.length === 0 ? (
                      <p className="text-xs text-slate-500 p-3 border border-slate-700 rounded-lg">
                        Nenhum template aprovado disponível
                      </p>
                    ) : (
                      <>
                        <Select value={selectedTemplateId} onValueChange={setSelectedTemplateId}>
                          <SelectTrigger className="bg-slate-800 border-slate-700 text-slate-200">
                            <SelectValue placeholder="Selecione um template..." />
                          </SelectTrigger>
                          <SelectContent className="bg-slate-800 border-slate-700">
                            {approvedMetaTemplates.map(t => (
                              <SelectItem key={t.id} value={t.id} className="text-slate-200">
                                {t.display_name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {selectedTemplateId && (() => {
                          const tpl = approvedMetaTemplates.find(t => t.id === selectedTemplateId);
                          return tpl ? (
                            <div className="p-3 rounded-lg bg-slate-800/50 border border-slate-700">
                              <p className="text-xs text-slate-400 whitespace-pre-wrap">{tpl.body_text}</p>
                            </div>
                          ) : null;
                        })()}
                      </>
                    )}
                  </div>
                )}

                {/* Seletor de conexão (obrigatório) */}
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-300">Qual conexão usar? *</label>
                  {connectionsForSelectedApi.length === 0 ? (
                    <p className="text-xs text-amber-400 p-3 border border-amber-500/30 bg-amber-500/10 rounded-lg">
                      Nenhuma conexão {selectedApiSource === 'meta' ? 'Meta' : 'Evolution'} ativa configurada.
                      Configure uma em Configurações → Conexões.
                    </p>
                  ) : (
                    <Select value={selectedConnectionId} onValueChange={setSelectedConnectionId}>
                      <SelectTrigger className="bg-slate-800 border-slate-700 text-slate-200">
                        <SelectValue placeholder="Selecione uma conexão..." />
                      </SelectTrigger>
                      <SelectContent className="bg-slate-800 border-slate-700">
                        {connectionsForSelectedApi.map(c => (
                          <SelectItem key={c.id} value={c.id} className="text-slate-200">
                            {c.name} ({c.phone_number})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>

                {/* Seletor de fila (obrigatório) */}
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-300">Qual fila vai atender? *</label>
                  {queues.filter(q => q.is_active).length === 0 ? (
                    <p className="text-xs text-amber-400 p-3 border border-amber-500/30 bg-amber-500/10 rounded-lg">
                      Nenhuma fila ativa configurada. Configure uma em Configurações → Filas.
                    </p>
                  ) : (
                    <Select value={selectedQueueId} onValueChange={setSelectedQueueId}>
                      <SelectTrigger className="bg-slate-800 border-slate-700 text-slate-200">
                        <SelectValue placeholder="Selecione uma fila..." />
                      </SelectTrigger>
                      <SelectContent className="bg-slate-800 border-slate-700">
                        {queues.filter(q => q.is_active).map(q => (
                          <SelectItem key={q.id} value={q.id} className="text-slate-200">
                            {q.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>

                {/* Seleção de Tags */}
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-300 flex items-center gap-2">
                    <Tag className="w-4 h-4" />
                    Tags (opcional)
                  </label>
                  <div className="flex flex-wrap gap-2 p-3 rounded-lg border border-slate-700 bg-slate-800/30 min-h-[60px]">
                    {availableTags.filter(t => t.is_active).length === 0 ? (
                      <p className="text-xs text-slate-500">Nenhuma tag disponível</p>
                    ) : (
                      availableTags.filter(t => t.is_active).map(tag => (
                        <button
                          key={tag.key}
                          // Grava o LABEL em selectedTagsForConv, não a key —
                          // mesma convenção de contacts.tags no resto do
                          // sistema (ver toggleContactTag/useConversations).
                          // Usar a key aqui gravava a versão slugificada
                          // (ex: "automax_oficina") em vez do nome real
                          // ("Automax Oficina"), perdendo cor/categoria.
                          onClick={() => handleToggleTagForConv(tag.label)}
                          className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-all ${
                            selectedTagsForConv.includes(tag.label)
                              ? 'ring-2 ring-offset-2 ring-offset-slate-900'
                              : 'opacity-70 hover:opacity-100'
                          }`}
                          style={{
                            backgroundColor: `${tag.color}20`,
                            borderColor: `${tag.color}50`,
                            color: tag.color,
                            ...(selectedTagsForConv.includes(tag.label) ? { ringColor: tag.color } : {})
                          }}
                        >
                          {tag.label}
                        </button>
                      ))
                    )}
                  </div>
                </div>

                {/* Botão de iniciar */}
                <Button
                  onClick={handleStartNewConversation}
                  disabled={
                    isCreatingConversation ||
                    (selectedApiSource === 'meta' && !selectedTemplateId) ||
                    !selectedConnectionId ||
                    !selectedQueueId
                  }
                  className="w-full h-11 gap-2"
                >
                  {isCreatingConversation ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Iniciando...
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      Iniciar Conversa
                    </>
                  )}
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Pipeline Drawer */}
      {activeChat && (
        <PipelineDrawer
          open={showPipelineDrawer}
          onClose={() => setShowPipelineDrawer(false)}
          contactId={activeChat.contactId}
          contactName={contactOverrides[activeChat.contactId]?.name ?? activeChat.contactName}
          teamMembers={teamMembers}
        />
      )}
    </div>
  );
};

export default ChatInterface;
