import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { ExternalLink, FileText, Loader2, MessageCircle } from "lucide-react";

import { leadService } from "@/api/services/lead.service";
import { usePermissionContext } from "@/context/PermissionContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface WaMessage {
  _id: string;
  direction: "in" | "out";
  message: string;
  msg_type: string;
  media_url?: string | null;
  received_at: string;
  auto_replied?: boolean;
}

interface WaMessagesResponse {
  data: WaMessage[];
  total: number;
  mobile: string | null;
  campaign: string;
}

const formatWhen = (value: string) =>
  new Date(value).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

const senderLabel = (m: WaMessage) => (m.direction === "in" ? "Customer" : m.auto_replied ? "Auto-reply" : "Team");

// Every WhatsApp message exchanged with the lead's number — e.g. the answers a
// customer typed after a Click-to-WhatsApp ad. Hidden when there are none.
export function LeadWhatsAppMessages({ lead }: { lead: any }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { canView } = usePermissionContext();

  const { data, isLoading, isError } = useQuery<WaMessagesResponse>({
    queryKey: ["lead-whatsapp-messages", lead?._id],
    queryFn: () => leadService.getWhatsAppMessages(lead._id),
    enabled: !!lead?._id && !!lead?.phonenumber,
    refetchInterval: 30000,
  });

  if (!lead?.phonenumber) return null;
  if (isLoading) {
    return (
      <div className="pt-6 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-400">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading WhatsApp messages…
      </div>
    );
  }
  if (isError || !data?.data?.length) return null;

  const messages = data.data;
  const inboxPath = `${pathname.startsWith("/staff") ? "/staff" : "/admin"}/whatsapp?tab=inbox&mobile=${data.mobile}`;

  return (
    <div className="pt-6 border-t border-slate-100 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 flex items-center gap-1">
            <MessageCircle className="h-3.5 w-3.5 text-green-600" /> WhatsApp messages
          </p>
          <Badge variant="outline" className="rounded-lg text-[10px]">{data.total}</Badge>
          {data.campaign && (
            <Badge variant="outline" className="rounded-lg text-[10px] text-green-700 border-green-200 bg-green-50">
              Ad: {data.campaign}
            </Badge>
          )}
        </div>
        {data.mobile && canView("WhatsApp") && (
          <Button variant="outline" size="sm" className="h-8 rounded-xl text-xs gap-1" onClick={() => navigate(inboxPath)}>
            <ExternalLink className="h-3.5 w-3.5" /> Open in Inbox
          </Button>
        )}
      </div>

      {data.total > messages.length && (
        <p className="text-xs text-slate-400">Showing the latest {messages.length} of {data.total} messages.</p>
      )}

      <div className="max-h-96 overflow-y-auto space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
        {messages.map((m) => (
          <div key={m._id} className={cn("flex", m.direction === "in" ? "justify-start" : "justify-end")}>
            <div
              className={cn(
                "max-w-[85%] rounded-xl px-3 py-2 text-sm shadow-sm",
                m.direction === "in" ? "bg-white border border-green-200" : "bg-slate-100 text-slate-600"
              )}
            >
              <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400 mb-0.5">
                {senderLabel(m)} · {formatWhen(m.received_at)}
              </div>
              {m.media_url &&
                (m.msg_type === "image" ? (
                  <a href={m.media_url} target="_blank" rel="noreferrer">
                    <img src={m.media_url} alt="" className="mb-1 max-h-40 rounded" />
                  </a>
                ) : m.msg_type === "video" ? (
                  <video src={m.media_url} controls preload="metadata" className="mb-1 max-h-48 max-w-full rounded bg-black" />
                ) : (
                  <a href={m.media_url} target="_blank" rel="noreferrer" className="mb-1 flex items-center gap-1 underline text-xs">
                    <FileText className="h-3.5 w-3.5" /> Attachment
                  </a>
                ))}
              {m.message ? (
                <p className="whitespace-pre-wrap break-words font-medium text-slate-800">{m.message}</p>
              ) : (
                !m.media_url && <p className="italic text-slate-400">[{m.msg_type} message]</p>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
