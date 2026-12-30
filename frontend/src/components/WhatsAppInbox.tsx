import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, post } from "../api/client";
import type {
  WhatsAppBusinessLabel,
  WhatsAppChatMessage,
  WhatsAppContactCandidate,
  WhatsAppConversationsResponse,
  WhatsAppConversationSummary,
  WhatsAppConversationThread,
} from "../api/types";

const EMPTY_CONVERSATIONS: WhatsAppConversationSummary[] = [];
const EMPTY_CONTACTS: WhatsAppContactCandidate[] = [];
const EMPTY_LABELS: WhatsAppBusinessLabel[] = [];

const LABEL_COLOR_PALETTE = [
  "bg-emerald-100 text-emerald-900 border-emerald-200",
  "bg-sky-100 text-sky-900 border-sky-200",
  "bg-amber-100 text-amber-900 border-amber-200",
  "bg-violet-100 text-violet-900 border-violet-200",
  "bg-rose-100 text-rose-900 border-rose-200",
  "bg-teal-100 text-teal-900 border-teal-200",
  "bg-orange-100 text-orange-900 border-orange-200",
  "bg-indigo-100 text-indigo-900 border-indigo-200",
];

function labelColorClass(color?: number): string {
  const idx = Math.abs(Number(color ?? 0)) % LABEL_COLOR_PALETTE.length;
  return LABEL_COLOR_PALETTE[idx];
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatChatTime(iso: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  const now = new Date();
  const sgtOpts: Intl.DateTimeFormatOptions = { timeZone: "Asia/Singapore" };
  const sameDay =
    dt.toLocaleDateString("en-SG", sgtOpts) ===
    now.toLocaleDateString("en-SG", sgtOpts);
  if (sameDay) {
    return dt.toLocaleTimeString("en-SG", {
      ...sgtOpts,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  }
  return dt.toLocaleDateString("en-SG", {
    ...sgtOpts,
    day: "numeric",
    month: "short",
  });
}

function formatBubbleTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleString("en-SG", {
    timeZone: "Asia/Singapore",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

function DeliveryTicks({ status }: { status: string | null }) {
  if (!status) return null;
  if (status === "read") {
    return (
      <span
        title="Read"
        className="font-bold tracking-[-0.18em] text-[#1d9bf0]"
      >
        ✓✓
      </span>
    );
  }
  if (status === "delivered") {
    return (
      <span
        title="Delivered"
        className="font-bold tracking-[-0.18em] text-[#54656f]"
      >
        ✓✓
      </span>
    );
  }
  if (status === "sent") {
    return (
      <span title="Sent" className="font-bold text-[#54656f]">
        ✓
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span title="Failed to send" className="font-bold text-[#c62828]">
        !
      </span>
    );
  }
  if (status === "queued" || status === "sending") {
    return (
      <span title={status} className="text-[#667781]">
        ◷
      </span>
    );
  }
  return null;
}

function kindCaption(msg: WhatsAppChatMessage): string | null {
  if (msg.direction === "inbound") {
    if (msg.rsvp_response) return "RSVP Reply";
    return null;
  }
  switch (msg.kind) {
    case "event_invite":
      return msg.event_title
        ? `Event Invite Poll · ${msg.event_title}`
        : "Event Invite Poll";
    case "event_update":
      return msg.event_title ? `Event Update · ${msg.event_title}` : "Event Update";
    case "enrollment_confirmed":
      return msg.event_title
        ? `Seat Confirmation · ${msg.event_title}`
        : "Seat Confirmation";
    case "event_cancelled":
      return "Event Cancellation";
    case "phone_sync":
      return "Sent from WhatsApp Business Phone";
    case "direct_message":
      return "Direct Coordinator Message";
    default:
      return msg.kind.replaceAll("_", " ");
  }
}

export function WhatsAppInbox({
  bridgeConnected,
  isBusinessHint = false,
  onOpenMember,
}: {
  bridgeConnected: boolean;
  isBusinessHint?: boolean;
  onOpenMember?: (personId: number) => void;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [labelFilter, setLabelFilter] = useState<string>("");
  const [showNewChat, setShowNewChat] = useState(false);
  const [newChatSearch, setNewChatSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [showLabelMenu, setShowLabelMenu] = useState(false);
  const [newLabelName, setNewLabelName] = useState("");
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const inboxQuery = useQuery<WhatsAppConversationsResponse>({
    queryKey: ["whatsapp-conversations"],
    queryFn: () =>
      get<WhatsAppConversationsResponse>("/api/whatsapp/admin/conversations"),
    refetchInterval: 6000,
  });

  const conversations = inboxQuery.data?.conversations ?? EMPTY_CONVERSATIONS;
  const contacts = inboxQuery.data?.contacts ?? EMPTY_CONTACTS;
  const allLabels = inboxQuery.data?.labels ?? EMPTY_LABELS;
  const isBusiness =
    Boolean(inboxQuery.data?.is_business_account) ||
    isBusinessHint ||
    allLabels.length > 0;

  const labelById = useMemo(() => {
    const m = new Map<string, WhatsAppBusinessLabel>();
    for (const l of allLabels) m.set(l.id, l);
    return m;
  }, [allLabels]);

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversations.filter((c) => {
      if (labelFilter && !c.label_ids.includes(labelFilter)) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.member_code ?? "").toLowerCase().includes(q) ||
        c.wa_id.toLowerCase().includes(q) ||
        c.last_message_text.toLowerCase().includes(q)
      );
    });
  }, [conversations, search, labelFilter]);

  const filteredContacts = useMemo(() => {
    const q = newChatSearch.trim().toLowerCase();
    return contacts.filter((c) => {
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.member_code.toLowerCase().includes(q) ||
        c.wa_id.includes(q)
      );
    });
  }, [contacts, newChatSearch]);

  const isDesktopViewport =
    typeof window !== "undefined" && window.innerWidth >= 1024;
  const effectiveSelectedKey =
    selectedKey ??
    (isDesktopViewport && filteredConversations.length > 0
      ? filteredConversations[0].key
      : null);

  const threadQuery = useQuery<WhatsAppConversationThread>({
    queryKey: ["whatsapp-thread", effectiveSelectedKey],
    queryFn: () =>
      get<WhatsAppConversationThread>(
        `/api/whatsapp/admin/conversations/${encodeURIComponent(effectiveSelectedKey!)}`,
      ),
    enabled: Boolean(effectiveSelectedKey),
    refetchInterval: 5000,
  });

  const activeConv = threadQuery.data?.conversation;
  const messages = threadQuery.data?.messages ?? [];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [effectiveSelectedKey, messages.length]);

  const sendMutation = useMutation({
    mutationFn: ({ personId, text }: { personId: number; text: string }) =>
      post<{ ok: boolean; message: WhatsAppChatMessage }>(
        `/api/whatsapp/admin/conversations/${personId}/send`,
        { text },
      ),
    onSuccess: () => {
      setDraft("");
      setSendError(null);
      void queryClient.invalidateQueries({ queryKey: ["whatsapp-thread", effectiveSelectedKey] });
      void queryClient.invalidateQueries({ queryKey: ["whatsapp-conversations"] });
      void queryClient.invalidateQueries({ queryKey: ["communications-activity"] });
    },
    onError: (err: Error) => {
      setSendError(err.message || "Failed to send WhatsApp message");
    },
  });

  const labelMutation = useMutation({
    mutationFn: ({
      personId,
      labelId,
      action,
    }: {
      personId: number;
      labelId: string;
      action: "add" | "remove";
    }) =>
      post<{ ok: boolean }>(
        `/api/whatsapp/admin/conversations/${personId}/labels`,
        { label_id: labelId, action },
      ),
    onSuccess: () => {
      setSendError(null);
      void queryClient.invalidateQueries({ queryKey: ["whatsapp-thread", effectiveSelectedKey] });
      void queryClient.invalidateQueries({ queryKey: ["whatsapp-conversations"] });
    },
    onError: (err: Error) => {
      setSendError(err.message || "Failed to update WhatsApp Business label");
    },
  });

  const createLabelMutation = useMutation({
    mutationFn: (name: string) =>
      post<{ ok: boolean; label?: WhatsAppBusinessLabel }>(
        "/api/whatsapp/admin/labels",
        { name, color: allLabels.length % 8 },
      ),
    onSuccess: () => {
      setNewLabelName("");
      setSendError(null);
      void queryClient.invalidateQueries({ queryKey: ["whatsapp-conversations"] });
    },
    onError: (err: Error) => {
      setSendError(err.message || "Failed to create label");
    },
  });

  function handleSend() {
    if (!activeConv?.person_id || !draft.trim() || sendMutation.isPending) return;
    sendMutation.mutate({ personId: activeConv.person_id, text: draft.trim() });
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-[#d4dedd] bg-white shadow-[0_2px_10px_rgba(5,53,49,0.06)]">
      <div className="grid min-h-[560px] lg:h-[640px] lg:grid-cols-[330px_minmax(0,1fr)]">
        {/* LEFT PANE: CONVERSATIONS LIST */}
        <aside
          className={`flex min-h-0 flex-col border-r border-[#dce5e4] bg-white ${
            selectedKey ? "hidden lg:flex" : "flex"
          }`}
        >
          <div className="flex items-center justify-between gap-2 bg-[#053531] px-4 py-3 text-white">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-sm font-bold">WhatsApp Inbox</h3>
                {isBusiness && (
                  <span className="rounded-full bg-[#3cbfb8]/25 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#b6f0ec]">
                    Business
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#a7d7d3]">
                {conversations.length} conversation
                {conversations.length === 1 ? "" : "s"}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowNewChat((v) => !v)}
                className="rounded-lg bg-[#0e6e68] px-2.5 py-1.5 text-xs font-bold text-white transition hover:bg-[#13857e]"
              >
                + New
              </button>
              <button
                type="button"
                title="Refresh inbox"
                onClick={() => {
                  void inboxQuery.refetch();
                  if (effectiveSelectedKey) void threadQuery.refetch();
                }}
                className="rounded-lg border border-white/20 px-2 py-1.5 text-xs font-semibold text-white/90 hover:bg-white/10"
              >
                ↻
              </button>
            </div>
          </div>

          {/* New Chat Picker */}
          {showNewChat && (
            <div className="border-b border-[#dce5e4] bg-[#f4f9f8] p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-[#053531]">
                  Start chat with consented member
                </p>
                <button
                  type="button"
                  onClick={() => setShowNewChat(false)}
                  className="text-xs font-semibold text-[#54656f] hover:text-[#111b21]"
                >
                  Close
                </button>
              </div>
              <input
                type="search"
                value={newChatSearch}
                onChange={(e) => setNewChatSearch(e.target.value)}
                placeholder="Search consented member…"
                className="mt-2 w-full rounded-lg border border-[#cad7d6] bg-white px-2.5 py-1.5 text-xs text-[#1f2a2e] focus:border-[#0e6e68] focus:outline-none"
              />
              <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
                {filteredContacts.length === 0 ? (
                  <p className="py-2 text-center text-[11px] text-[#54656f]">
                    No consented members match.
                  </p>
                ) : (
                  filteredContacts.slice(0, 25).map((ct) => (
                    <button
                      key={ct.person_id}
                      type="button"
                      onClick={() => {
                        setSelectedKey(`person:${ct.person_id}`);
                        setShowNewChat(false);
                        setNewChatSearch("");
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-[#dff3f1]"
                    >
                      <span className="truncate font-semibold text-[#111b21]">
                        {ct.name}{" "}
                        <span className="font-normal text-[#54656f]">
                          ({ct.member_code})
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] text-[#0e6e68]">
                        {ct.phone_masked}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Search & Label Filter */}
          <div className="space-y-2 border-b border-[#e9edef] bg-[#f7f9f9] p-2.5">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search chats, member ID, or message…"
              className="w-full rounded-xl border border-[#d6e0df] bg-white px-3 py-2 text-xs text-[#111b21] placeholder:text-[#667781] focus:border-[#0e6e68] focus:outline-none"
            />
            {allLabels.length > 0 && (
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setLabelFilter("")}
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    labelFilter === ""
                      ? "border-[#0e6e68] bg-[#0e6e68] text-white"
                      : "border-[#d4dedd] bg-white text-[#54656f]"
                  }`}
                >
                  All
                </button>
                {allLabels.map((lbl) => (
                  <button
                    key={lbl.id}
                    type="button"
                    onClick={() =>
                      setLabelFilter((prev) => (prev === lbl.id ? "" : lbl.id))
                    }
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                      labelFilter === lbl.id
                        ? "border-[#053531] bg-[#053531] text-white"
                        : labelColorClass(lbl.color)
                    }`}
                  >
                    {lbl.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Conversation Rows */}
          <div className="flex-1 overflow-y-auto divide-y divide-[#f0f2f5]">
            {inboxQuery.isLoading ? (
              <p className="p-4 text-xs text-[#667781]">Loading conversations…</p>
            ) : filteredConversations.length === 0 ? (
              <div className="p-6 text-center">
                <p className="text-sm font-semibold text-[#111b21]">
                  No WhatsApp chats yet
                </p>
                <p className="mt-1 text-xs text-[#667781]">
                  Send an event invite or tap <strong>+ New</strong> to message a
                  consented member directly.
                </p>
              </div>
            ) : (
              filteredConversations.map((c) => {
                const isSelected = c.key === effectiveSelectedKey;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => {
                      setSelectedKey(c.key);
                      setShowLabelMenu(false);
                      setSendError(null);
                    }}
                    className={`flex w-full items-start gap-3 px-3.5 py-3 text-left transition ${
                      isSelected ? "bg-[#e7f4f2]" : "hover:bg-[#f5f6f6]"
                    }`}
                  >
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#0e6e68] text-xs font-bold text-white">
                      {initialsOf(c.name)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-[#111b21]">
                          {c.name}
                        </span>
                        <span className="shrink-0 text-[11px] tabular-nums text-[#667781]">
                          {formatChatTime(c.last_message_at)}
                        </span>
                      </div>
                      <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-[#54656f]">
                        {c.last_message_direction === "outbound" && (
                          <DeliveryTicks status={c.last_message_status} />
                        )}
                        <span className="truncate">
                          {c.last_message_text || "No messages yet"}
                        </span>
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        {c.member_code && (
                          <span className="rounded bg-[#eef3f2] px-1.5 py-0.5 text-[10px] font-semibold text-[#3b4a54]">
                            {c.member_code}
                          </span>
                        )}
                        {c.latest_rsvp && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              c.latest_rsvp.response === "yes"
                                ? "bg-emerald-100 text-emerald-800"
                                : c.latest_rsvp.response === "no"
                                  ? "bg-rose-100 text-rose-800"
                                  : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            RSVP: {c.latest_rsvp.response}
                          </span>
                        )}
                        {c.label_ids.map((lid) => {
                          const lbl = labelById.get(lid);
                          if (!lbl) return null;
                          return (
                            <span
                              key={lid}
                              className={`rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${labelColorClass(lbl.color)}`}
                            >
                              {lbl.name}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* RIGHT PANE: ACTIVE CHAT THREAD */}
        <section
          className={`flex min-h-0 flex-col bg-[#efeae2] ${
            selectedKey ? "flex" : "hidden lg:flex"
          }`}
        >
          {!effectiveSelectedKey ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="flex size-14 items-center justify-center rounded-2xl bg-[#0e6e68]/10 text-2xl text-[#0e6e68]">
                💬
              </div>
              <h3 className="mt-3 text-base font-bold text-[#111b21]">
                CU-OS WhatsApp Conversation View
              </h3>
              <p className="mt-1 max-w-sm text-xs leading-relaxed text-[#54656f]">
                Select a conversation on the left — or click{" "}
                <strong>+ New</strong> — to view sent event polls, live delivery &amp;
                read ticks, volunteer replies, WhatsApp Business labels, and send
                1-to-1 follow-ups.
              </p>
            </div>
          ) : (
            <>
              {/* Chat Header */}
              <div className="border-b border-[#d6dedd] bg-[#f4f7f7] px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSelectedKey(null)}
                      className="rounded-lg border border-[#d0dada] bg-white px-2.5 py-1 text-xs font-bold text-[#053531] lg:hidden"
                    >
                      ← Back
                    </button>
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#0e6e68] text-xs font-bold text-white">
                      {initialsOf(activeConv?.name || "?")}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {activeConv?.person_id && onOpenMember ? (
                          <button
                            type="button"
                            onClick={() => onOpenMember(activeConv.person_id!)}
                            className="truncate text-sm font-bold text-[#111b21] hover:text-[#0e6e68] hover:underline"
                          >
                            {activeConv.name}
                          </button>
                        ) : (
                          <h3 className="truncate text-sm font-bold text-[#111b21]">
                            {activeConv?.name || "Loading…"}
                          </h3>
                        )}
                        {activeConv?.member_code && (
                          <span className="rounded bg-[#dff3f1] px-1.5 py-0.5 text-[10px] font-bold text-[#075f5d]">
                            {activeConv.member_code}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#54656f]">
                        {activeConv?.phone_masked}
                        {activeConv?.latest_rsvp && (
                          <>
                            {" · "}
                            Latest RSVP:{" "}
                            <strong className="uppercase">
                              {activeConv.latest_rsvp.response}
                            </strong>
                            {activeConv.latest_rsvp.event_title
                              ? ` (${activeConv.latest_rsvp.event_title})`
                              : ""}
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Business Labels Toggle */}
                  {activeConv?.person_id && (
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setShowLabelMenu((v) => !v)}
                        className="rounded-lg border border-[#c7d6d5] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#053531] hover:border-[#0e6e68]"
                      >
                        🏷 Labels ({activeConv.label_ids.length})
                      </button>

                      {showLabelMenu && (
                        <div className="absolute right-0 z-20 mt-1.5 w-64 rounded-xl border border-[#d4dedd] bg-white p-3 shadow-lg">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-[#053531]">
                              WhatsApp Business Labels
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowLabelMenu(false)}
                              className="text-xs text-[#667781] hover:text-[#111b21]"
                            >
                              ✕
                            </button>
                          </div>

                          <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
                            {allLabels.length === 0 ? (
                              <p className="text-[11px] text-[#667781]">
                                No Business labels synced yet. Create one below or
                                add labels in your WhatsApp Business app.
                              </p>
                            ) : (
                              allLabels.map((lbl) => {
                                const applied = activeConv.label_ids.includes(lbl.id);
                                return (
                                  <button
                                    key={lbl.id}
                                    type="button"
                                    disabled={labelMutation.isPending}
                                    onClick={() =>
                                      labelMutation.mutate({
                                        personId: activeConv.person_id!,
                                        labelId: lbl.id,
                                        action: applied ? "remove" : "add",
                                      })
                                    }
                                    className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs hover:bg-[#f4f7f7]"
                                  >
                                    <span
                                      className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${labelColorClass(lbl.color)}`}
                                    >
                                      {lbl.name}
                                    </span>
                                    <span className="text-[11px] font-bold text-[#0e6e68]">
                                      {applied ? "✓ Remove" : "+ Add"}
                                    </span>
                                  </button>
                                );
                              })
                            )}
                          </div>

                          {bridgeConnected && (
                            <form
                              className="mt-2.5 flex gap-1.5 border-t border-[#e9edef] pt-2.5"
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (newLabelName.trim()) {
                                  createLabelMutation.mutate(newLabelName.trim());
                                }
                              }}
                            >
                              <input
                                type="text"
                                value={newLabelName}
                                onChange={(e) => setNewLabelName(e.target.value)}
                                placeholder="New Business label…"
                                className="min-w-0 flex-1 rounded-lg border border-[#cad7d6] px-2 py-1 text-xs focus:border-[#0e6e68] focus:outline-none"
                              />
                              <button
                                type="submit"
                                disabled={
                                  !newLabelName.trim() || createLabelMutation.isPending
                                }
                                className="rounded-lg bg-[#0e6e68] px-2.5 py-1 text-xs font-bold text-white disabled:opacity-50"
                              >
                                Add
                              </button>
                            </form>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Active Labels Row */}
                {activeConv && activeConv.label_ids.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {activeConv.label_ids.map((lid) => {
                      const lbl = labelById.get(lid);
                      if (!lbl) return null;
                      return (
                        <span
                          key={lid}
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${labelColorClass(lbl.color)}`}
                        >
                          {lbl.name}
                          {activeConv.person_id && (
                            <button
                              type="button"
                              title={`Remove ${lbl.name}`}
                              onClick={() =>
                                labelMutation.mutate({
                                  personId: activeConv.person_id!,
                                  labelId: lid,
                                  action: "remove",
                                })
                              }
                              className="ml-0.5 opacity-70 hover:opacity-100"
                            >
                              ×
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Message Timeline Canvas */}
              <div className="flex-1 space-y-2.5 overflow-y-auto px-4 py-4">
                {threadQuery.isLoading ? (
                  <p className="text-center text-xs text-[#54656f]">
                    Loading messages…
                  </p>
                ) : messages.length === 0 ? (
                  <div className="mx-auto my-8 max-w-xs rounded-xl bg-white/90 px-4 py-3 text-center text-xs text-[#54656f] shadow-2xs">
                    No messages sent or received in this chat yet. Type below to
                    send the first WhatsApp message.
                  </div>
                ) : (
                  messages.map((m) => {
                    const isOut = m.direction === "outbound";
                    const caption = kindCaption(m);
                    return (
                      <div
                        key={m.id}
                        className={`flex ${isOut ? "justify-end" : "justify-start"}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm shadow-[0_1px_1px_rgba(11,20,26,0.12)] sm:max-w-[75%] ${
                            isOut
                              ? "rounded-tr-sm bg-[#d9fdd3] text-[#111b21]"
                              : "rounded-tl-sm bg-white text-[#111b21]"
                          }`}
                        >
                          {caption && (
                            <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[#0e6e68]">
                              {caption}
                            </p>
                          )}

                          <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">
                            {m.text}
                          </p>

                          {m.poll_options && m.poll_options.length > 0 && (
                            <div className="mt-2 space-y-1 rounded-xl border border-[#0e6e68]/15 bg-white/75 p-2">
                              <p className="text-[10px] font-bold uppercase tracking-wider text-[#54656f]">
                                WhatsApp Poll · Select one
                              </p>
                              {m.poll_options.map((opt) => (
                                <div
                                  key={opt}
                                  className="flex items-center gap-2 rounded-lg border border-[#d6e4e2] bg-white px-2.5 py-1 text-xs font-medium text-[#111b21]"
                                >
                                  <span className="size-3 rounded-full border-2 border-[#0e6e68]" />
                                  <span>{opt}</span>
                                </div>
                              ))}
                            </div>
                          )}

                          {m.rsvp_response && (
                            <div className="mt-1.5">
                              <span
                                className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  m.rsvp_response === "yes"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : m.rsvp_response === "no"
                                      ? "bg-rose-100 text-rose-800"
                                      : "bg-amber-100 text-amber-800"
                                }`}
                              >
                                Recorded RSVP: {m.rsvp_response}
                              </span>
                            </div>
                          )}

                          {m.error && (
                            <p className="mt-1.5 rounded bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700">
                              Failed: {m.error}
                            </p>
                          )}

                          <div className="mt-1 flex items-center justify-end gap-1.5 text-[10px] tabular-nums text-[#667781]">
                            <span>{formatBubbleTime(m.timestamp)}</span>
                            {isOut && <DeliveryTicks status={m.status} />}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>

              {/* Error Banner */}
              {sendError && (
                <div className="border-t border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-800">
                  {sendError}
                </div>
              )}

              {/* Direct Reply Composer */}
              <div className="border-t border-[#d6dedd] bg-[#f0f2f5] p-3">
                {activeConv?.person_id &&
                activeConv.whatsapp_consent &&
                !activeConv.is_test ? (
                  <div className="flex items-end gap-2">
                    <textarea
                      rows={1}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          handleSend();
                        }
                      }}
                      placeholder={
                        bridgeConnected
                          ? `Message ${activeConv.name} on WhatsApp…`
                          : "WhatsApp bridge is disconnected — connect above to send"
                      }
                      disabled={!bridgeConnected || sendMutation.isPending}
                      className="max-h-28 min-h-[40px] flex-1 resize-y rounded-xl border border-[#cfd8d7] bg-white px-3 py-2 text-sm text-[#111b21] placeholder:text-[#667781] focus:border-[#0e6e68] focus:outline-none disabled:bg-[#f4f6f6]"
                    />
                    <button
                      type="button"
                      onClick={handleSend}
                      disabled={
                        !bridgeConnected ||
                        !draft.trim() ||
                        sendMutation.isPending
                      }
                      className="min-h-[40px] shrink-0 rounded-xl bg-[#0e6e68] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#095b56] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {sendMutation.isPending ? "Sending…" : "Send"}
                    </button>
                  </div>
                ) : (
                  <p className="text-center text-xs text-[#54656f]">
                    {activeConv?.is_test
                      ? "Direct WhatsApp sending is disabled for QA/test records."
                      : "1-to-1 WhatsApp replies from CU-OS require a registered member with WhatsApp messaging consent."}
                  </p>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
