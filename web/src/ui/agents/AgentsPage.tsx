/**
 * Agents. With rakazo set up (server/src/rakazo, docs/RAKAZO.md) the tab is the owner's rakazo
 * instance in btd's skin; without it, the Hermes page below.
 *
 * The Hermes page: Gabriel's Hermes bots in btd, laid out as rakazo lays out its bots. The rail
 * lists the bots and their chats (one continuous history per chat, grouped by day); the
 * middle is the open chat with its composer; the panel beside it is the bot itself: what
 * it is doing now, its tasks, its memory and its role. Hermes stays the engine and the
 * source of truth; btd keeps nothing but the chosen bot filter (docs/HERMES.md).
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Menu, MenuTrigger, MenuContent, MenuItem, MenuSeparator } from '@makeplane/propel/components/menu';
import { AddOutline, ChevronDownOutline, ChevronLeftOutline, DeleteOutline, EditOutline, MoreHorizontalOutline, RightSidePaneOutline } from '@makeplane/propel/icons';
import type { AgentProfile, AgentSession } from '@btd/shared/agents';
import type { BtdClient } from '../../api';
import { Button, EmptyState, IconButton, SearchField } from '../primitives';
import { LoadingDots } from '../geist';
import { confirmAction } from '../banners';
import type { AgentsStore } from './store';
import { BotPanel, type PanelTab } from './BotPanel';
import { BotMark, Thread, ThreadBoundary } from './Thread';
import { RakazoTab, useRakazoStatus } from './RakazoTab';
import { SOURCE_LABELS, groupSessions, relativeTime, sessionTitle } from './model';

export type AgentRoute = { profile: string | null; session: string | null };
type Props = { store: AgentsStore; api: () => BtdClient; route: AgentRoute; onOpen: (profile: string | null, session: string | null) => void };

export function AgentsPage(props: Props) {
  const [rakazo, retry] = useRakazoStatus(props.api);
  if (rakazo === undefined) return <EmptyState title="Opening Agents…" loading />;
  if (rakazo?.configured && rakazo.url) return <RakazoTab status={rakazo} onRetry={retry} />;
  return <HermesAgentsPage {...props} />;
}

function HermesAgentsPage({ store, api, route, onOpen }: Props) {
  const state = useSyncExternalStore(store.subscribe, store.snapshot);
  const [search, setSearch] = useState('');
  const [panel, setPanel] = useState<PanelTab | null>(() => { try { return (localStorage.getItem('btd.agents.panel') as PanelTab | null) || null; } catch { return null; } });
  const showPanel = (tab: PanelTab | null) => { setPanel(tab); try { if (tab) localStorage.setItem('btd.agents.panel', tab); else localStorage.removeItem('btd.agents.panel'); } catch { /* fine */ } };
  // The address decides what is open; the store follows it.
  useEffect(() => { if (route.profile && route.session) void store.open(route.profile, route.session); else store.close(); }, [route.profile, route.session, store]);
  useEffect(() => { if (route.profile !== state.filter && !route.session) store.setFilter(route.profile); }, [route.profile]); // eslint-disable-line react-hooks/exhaustive-deps
  const profiles = state.profiles;
  const open = state.current;
  const currentProfile = route.profile ?? state.current?.profile ?? state.filter;
  const bot = profiles.find((p) => p.name === currentProfile);
  const filterBot = profiles.find((p) => p.name === state.filter);
  const needle = search.trim().toLowerCase();
  // Empty chats (a terminal that was opened and closed) stay out of the way unless this tab started them.
  const sessions = useMemo(() => state.sessions.filter((s) => (s.messageCount > 0 || store.created.has(s.id) || (open?.id === s.id && open.profile === s.profile))
    && (!needle || sessionTitle(s).toLowerCase().includes(needle) || (profiles.find((p) => p.name === s.profile)?.label ?? s.profile).toLowerCase().includes(needle))), [state.sessions, needle, profiles, store, open]);
  const groups = useMemo(() => groupSessions(sessions), [sessions]);
  const startChat = async (profile: string) => { const session = await store.newChat(profile); if (session) onOpen(profile, session.id); };
  const openSession = state.session ?? state.sessions.find((s) => s.id === open?.id && s.profile === open?.profile) ?? null;
  const panelBot = bot ?? filterBot ?? profiles[0];
  const unconfigured = state.status && !state.status.configured;

  return (
    <div className="btd-agents" data-open={open ? '1' : undefined} data-panel={panel && panelBot ? '1' : undefined}>
      <header className="btd-toolbar btd-agents-toolbar">
        {open && <IconButton label="Back to chats" className="btd-agents-back" onClick={() => onOpen(state.filter, null)}><ChevronLeftOutline /></IconButton>}
        <h1 className="btd-crumbs"><span>Agents</span><span aria-hidden>/</span>
          <Menu>
            <MenuTrigger render={<button type="button" className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-1.5 py-1 text-body-sm-medium text-primary hover:bg-layer-transparent-hover">
              {filterBot && <BotMark profile={filterBot} size={14} />}{filterBot ? filterBot.label : 'All bots'}<ChevronDownOutline className="size-3.5 text-tertiary" /></button>} />
            <MenuContent>
              <MenuItem label="All bots" selected={!state.filter} onClick={() => onOpen(null, null)} />
              {profiles.map((p) => <MenuItem key={p.name} label={p.label} secondaryText={p.name} selected={state.filter === p.name} icon={<span className="size-2 rounded-full" style={{ background: p.color }} />} onClick={() => onOpen(p.name, null)} />)}
            </MenuContent>
          </Menu>
        </h1>
        {openSession && <span className="btd-agents-title truncate text-body-sm-medium text-primary" title={sessionTitle(openSession)}>{sessionTitle(openSession)}</span>}
        <span className="flex-1" />
        {!open && <SearchField label="Search chats" value={search} onChange={setSearch} />}
        {open && openSession && <Menu>
          <MenuTrigger render={<Button aria-label="Chat actions"><MoreHorizontalOutline className="size-4" /></Button>} />
          <MenuContent align="end">
            <MenuItem label="Rename" icon={<EditOutline className="size-3.5" />} onClick={() => { const title = window.prompt('Chat title', sessionTitle(openSession)); if (title?.trim()) void store.rename(title.trim()); }} />
            <MenuSeparator />
            <MenuItem label="Delete chat" icon={<DeleteOutline className="size-3.5" />} onClick={() => void (async () => {
              if (await confirmAction({ label: <>Delete “{sessionTitle(openSession)}” on the Hermes host? This cannot be undone.</>, confirm: 'Delete', variant: 'error' })) { if (await store.remove(openSession.profile, openSession.id)) onOpen(state.filter, null); }
            })()} />
          </MenuContent>
        </Menu>}
        {panelBot && <Button aria-pressed={!!panel} aria-label={panel ? 'Hide the bot panel' : 'Show the bot panel'} onClick={() => showPanel(panel ? null : 'now')}><RightSidePaneOutline className="size-4" aria-hidden /><span className="btd-wide-label hidden sm:inline">{panelBot.label}</span></Button>}
        {filterBot ? <Button tone="primary" onClick={() => void startChat(filterBot.name)} disabled={!filterBot.hasKey}><AddOutline className="size-3.5" aria-hidden /><span className="btd-wide-label hidden sm:inline">New chat</span></Button>
          : <Menu>
            <MenuTrigger render={<Button tone="primary" disabled={!profiles.some((p) => p.hasKey)}><AddOutline className="size-3.5" aria-hidden /><span className="btd-wide-label hidden sm:inline">New chat</span><ChevronDownOutline className="size-3.5" aria-hidden /></Button>} />
            <MenuContent align="end">{profiles.filter((p) => p.hasKey).map((p) => <MenuItem key={p.name} label={p.label} secondaryText={p.description.slice(0, 60)} icon={<span className="size-2 rounded-full" style={{ background: p.color }} />} onClick={() => void startChat(p.name)} />)}</MenuContent>
          </Menu>}
      </header>

      <div className="btd-agents-body">
        <nav className="btd-agents-rail" aria-label="Chats">
          <div className="btd-bots" role="tablist" aria-label="Bots">
            <button type="button" role="tab" aria-selected={!state.filter} onClick={() => onOpen(null, null)}><span className="btd-bot-all" aria-hidden>∗</span><span>All</span></button>
            {profiles.map((p) => <button key={p.name} type="button" role="tab" aria-selected={state.filter === p.name} title={p.description || p.label} onClick={() => onOpen(p.name, null)} data-nokey={!p.hasKey || undefined}>
              <BotMark profile={p} size={24} />{state.sessions.some((s) => s.profile === p.name && store.isUnread(s)) && <span className="btd-dot btd-bot-live" aria-label="unread" />}<span>{p.label}</span></button>)}
          </div>
          {unconfigured && <EmptyState title="Hermes is not connected" action={<a href="/?settings=agents#settings" className="btd-button btd-button-primary">Open Settings</a>}>Enter the Hermes API address and a key for each bot in Settings › Agents.</EmptyState>}
          {!unconfigured && state.sessionsError && !state.sessions.length && <EmptyState title="The chats could not be loaded">{state.sessionsError}</EmptyState>}
          {state.sessionErrors.map((e) => <p key={e.profile} className="btd-agents-rail-error" role="alert">{profiles.find((p) => p.name === e.profile)?.label ?? e.profile}: {e.message}</p>)}
          {!unconfigured && !state.sessionsError && state.sessionsLoading && !state.sessions.length && <p className="btd-thread-empty"><LoadingDots>Loading chats</LoadingDots></p>}
          {!unconfigured && !state.sessionsLoading && !state.sessionsError && !sessions.length && state.sessions.length > 0 && <p className="btd-thread-empty">No chat matches.</p>}
          <div className="btd-chat-list">
            {groups.map((group) => <section key={group.label} aria-label={group.label}>
              <h2 className="btd-chat-group">{group.label}</h2>
              {group.sessions.map((s) => <ChatRow key={`${s.profile}/${s.id}`} session={s} profile={profiles.find((p) => p.name === s.profile)} showBot={!state.filter} active={open?.id === s.id && open.profile === s.profile} unread={store.isUnread(s)} onOpen={() => onOpen(s.profile, s.id)} />)}
            </section>)}
          </div>
        </nav>

        <section className="btd-agents-main" aria-label="Conversation">
          {open ? <ThreadBoundary key={`${open.profile}/${open.id}`} onReset={() => { store.close(); void store.open(open.profile, open.id); }}>
              <Thread store={store} api={api} profile={bot} profileName={open.profile} messages={state.messages} run={state.run} hasOlder={state.hasOlder} loading={state.messagesLoading} error={state.messagesError} /></ThreadBoundary>
            : <EmptyState title={filterBot ? `Talk to ${filterBot.label}` : 'Pick a chat'} action={filterBot && filterBot.hasKey ? <Button tone="primary" onClick={() => void startChat(filterBot.name)}>New chat with {filterBot.label}</Button> : undefined}>
              {filterBot ? filterBot.description || 'Open a chat on the left or start a new one.' : 'Every bot\'s chats are on the left, including the ones that happened on Telegram. Open one to read and continue it.'}
            </EmptyState>}
        </section>

        {panel && panelBot && <BotPanel api={api} profile={panelBot} tab={panel} onTab={showPanel} onClose={() => showPanel(null)} onOpenSession={(profile, id) => onOpen(profile, id)} />}
      </div>
    </div>
  );
}

function ChatRow({ session, profile, showBot, active, unread, onOpen }: { session: AgentSession; profile: AgentProfile | undefined; showBot: boolean; active: boolean; unread: boolean; onOpen: () => void }) {
  return <button type="button" className="btd-chat-row" aria-current={active ? 'true' : undefined} data-unread={unread || undefined} onClick={onOpen}>
    {showBot ? <BotMark profile={profile} size={24} /> : <span className="btd-chat-spacer" aria-hidden />}
    <span className="btd-chat-text">
      <span className="btd-chat-title">{sessionTitle(session)}</span>
      <span className="btd-chat-meta">{unread && <span className="btd-dot" aria-label="unread" />}{showBot && <>{profile?.label ?? session.profile} · </>}{session.messageCount} messages{session.source !== 'telegram' && <> · {SOURCE_LABELS[session.source] ?? session.source}</>} · {relativeTime(session.lastActive)}</span>
    </span>
  </button>;
}
