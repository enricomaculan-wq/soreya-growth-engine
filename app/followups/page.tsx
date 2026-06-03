"use client";

import { useEffect, useState } from "react";
import { api, Badge, Button, Followup, formatDate, hasValidWhatsappPhone, inputClass, normalizePhoneForWaMe, PageTitle, Panel, compactDraftClass } from "../ui";

function outlookUrl(email: string, subject: string | null, body: string) {
  const url = new URL("https://outlook.office.com/mail/deeplink/compose");
  url.searchParams.set("to", email);
  url.searchParams.set("subject", subject || "");
  url.searchParams.set("body", body);
  return url.toString();
}

export default function FollowupsPage() {
  const [followups, setFollowups] = useState<Followup[]>([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    const data = await api<{ followups: Followup[] }>("/api/followups");
    setFollowups(data.followups);
  }

  useEffect(() => {
    load().catch((error) => setNotice(error.message));
  }, []);

  async function open(followup: Followup) {
    await navigator.clipboard.writeText(followup.body || "");
    if (followup.channel === "whatsapp" && hasValidWhatsappPhone(followup.whatsapp)) {
      window.open(`https://wa.me/${normalizePhoneForWaMe(followup.whatsapp)}?text=${encodeURIComponent(followup.body)}`, "_blank", "noopener,noreferrer");
    } else if (followup.channel === "email" && followup.email) {
      window.open(outlookUrl(followup.email, followup.subject, followup.body), "_blank", "noopener,noreferrer");
    } else if (followup.channel === "instagram" && followup.instagram) {
      window.open(followup.instagram, "_blank", "noopener,noreferrer");
    }
    setNotice("Follow-up copiato e canale aperto se disponibile.");
  }

  async function update(id: number, status: "sent" | "skipped") {
    setBusy(`${status}-${id}`);
    setNotice("");
    try {
      await api("/api/followups", { method: "PATCH", body: JSON.stringify({ id, status }) });
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore aggiornamento");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main>
      <PageTitle title="Follow-ups" subtitle="Follow-up dovuti, apertura manuale del canale e stato finale deciso dall'utente." />

      {notice ? <div className="mb-4 rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-mint">{notice}</div> : null}

      <div className="space-y-2">
        {followups.map((followup) => (
          <Panel key={followup.id} className="!p-3">
            {(() => {
              const canOpenChannel =
                (followup.channel === "whatsapp" && hasValidWhatsappPhone(followup.whatsapp)) ||
                (followup.channel === "email" && Boolean(followup.email)) ||
                (followup.channel === "instagram" && Boolean(followup.instagram));

              return (
            <div className="grid gap-3 xl:grid-cols-[0.7fr_1.3fr]">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <h2 className="text-base font-semibold text-white">{followup.company_name}</h2>
                  <Badge tone="warn">{formatDate(followup.due_at)}</Badge>
                  <Badge>{followup.channel}</Badge>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Button disabled={busy !== null || !canOpenChannel} onClick={() => open(followup)}>
                    Apri
                  </Button>
                  <Button variant="secondary" disabled={busy !== null} onClick={() => update(followup.id, "sent")}>
                    Inviato
                  </Button>
                  <Button variant="ghost" disabled={busy !== null} onClick={() => update(followup.id, "skipped")}>
                    Salta
                  </Button>
                </div>
              </div>
              <textarea className={compactDraftClass} readOnly value={followup.body || ""} />
            </div>
              );
            })()}
          </Panel>
        ))}
        {!followups.length ? <Panel className="text-sm text-slate-400">Nessun follow-up dovuto.</Panel> : null}
      </div>
    </main>
  );
}
