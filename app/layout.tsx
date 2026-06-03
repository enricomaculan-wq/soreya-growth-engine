import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Soreya Growth Engine",
  description: "Dashboard locale per outreach assistito Soreya System"
};

const nav = [
  { href: "/", label: "Home" },
  { href: "/queue", label: "Queue" },
  { href: "/queue/today", label: "Invia oggi" },
  { href: "/campaigns", label: "Campaigns" },
  { href: "/leads", label: "Leads" },
  { href: "/messages", label: "Messages" },
  { href: "/followups", label: "Follow-ups" },
  { href: "/replies", label: "Replies" },
  { href: "/replies/new", label: "Reply Playbook" },
  { href: "/call-prep", label: "Call Prep" },
  { href: "/proposals", label: "Proposals" },
  { href: "/settings", label: "Settings" }
];

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="it">
      <body className="min-h-screen antialiased">
        <div className="mx-auto flex min-h-screen w-full max-w-[1480px] gap-5 px-4 py-4 lg:px-6">
          <aside className="hidden w-64 shrink-0 rounded-lg border border-white/10 bg-white/[0.045] p-4 shadow-2xl shadow-black/20 lg:block">
            <Link href="/" className="block rounded-md px-2 py-2">
              <div className="text-sm uppercase tracking-[0.22em] text-mint">Soreya System</div>
              <div className="mt-2 text-2xl font-semibold text-white">Growth Engine</div>
            </Link>
            <nav className="mt-8 space-y-1">
              {nav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="block rounded-md px-3 py-2 text-sm font-medium text-slate-300 transition hover:bg-white/10 hover:text-white"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
            <div className="mt-8 rounded-md border border-mint/20 bg-mint/10 p-3 text-xs leading-5 text-slate-200">
              Invio da app Mac: WhatsApp e Mail. Usa Invia oggi per il flusso guidato — nessun invio automatico.
            </div>
          </aside>
          <div className="min-w-0 flex-1">
            <header className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.045] p-3 lg:hidden">
              <Link href="/" className="font-semibold text-white">
                Soreya Growth
              </Link>
              <nav className="flex gap-2 overflow-x-auto text-sm text-slate-300">
                {nav.map((item) => (
                  <Link key={item.href} href={item.href} className="whitespace-nowrap rounded-md px-2 py-1 hover:bg-white/10">
                    {item.label}
                  </Link>
                ))}
              </nav>
            </header>
            {children}
          </div>
        </div>
      </body>
    </html>
  );
}
