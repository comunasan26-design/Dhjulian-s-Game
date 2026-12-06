"use client";

import "../tavern/tavern.css";
import "./profile.css";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import type { Avatar } from "@/lib/avatar";
import type { HistoryRow, ProfileData } from "@/lib/profile";
import { useVeilHold } from "../PageVeil";
import type { AvatarStage } from "../avatar/stage";
import { Icon, TavernDefs, Torn, WoodBrassDefs } from "../tavern/Art";
import { Dust } from "../tavern/Dust";
import { tavernFonts } from "../tavern/fonts";

const CharacterCreator = dynamic(() => import("./CharacterCreator").then((m) => m.CharacterCreator), {
  ssr: false,
  loading: () => (
    <div className="pf-cc pf-cc-wait" aria-busy>
      <i className="pf-spin" />
    </div>
  ),
});

const noSub = () => () => {};
/** PC com mouse e tela larga: só nele existe o personagem 3D */
const desktopQuery = "(hover: hover) and (pointer: fine) and (min-width: 900px)";
function useDesktop(): boolean | null {
  return useSyncExternalStore(
    (cb) => {
      const m = matchMedia(desktopQuery);
      m.addEventListener("change", cb);
      addEventListener("resize", cb);
      return () => {
        m.removeEventListener("change", cb);
        removeEventListener("resize", cb);
      };
    },
    () => matchMedia(desktopQuery).matches && innerWidth / innerHeight >= 1.1,
    () => null,
  );
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: "numeric" });
function when(iso: string): string {
  const d = Date.now() - new Date(iso).getTime();
  const min = Math.round(d / 60000);
  if (min < 1) return "agora há pouco";
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  const days = Math.round(h / 24);
  if (days < 7) return days === 1 ? "ontem" : `há ${days} dias`;
  return fmtDate(iso);
}

export function ProfilePage({ data }: { data: ProfileData }) {
  const desktop = useDesktop();
  // datas relativas só no navegador (o servidor tem outro relógio e outro fuso)
  const mounted = useSyncExternalStore(noSub, () => true, () => false);
  const [avatar, setAvatar] = useState<Avatar>(data.avatar);
  const [editing, setEditing] = useState(false);
  const [portraitReady, setPortraitReady] = useState(false);
  useVeilHold(desktop === null || (desktop && !portraitReady));

  const { stats } = data;
  return (
    <div className={`tv tv-pf ${tavernFonts}`}>
      <TavernDefs />
      <WoodBrassDefs />
      <div className="pf-table" aria-hidden />
      <div className="pf-scroll" inert={editing || undefined}>
        <div className={`pf-col ${desktop ? "wide" : ""}`}>
          {desktop && (
            <aside className="pf-side">
              <Portrait avatar={avatar} onReady={() => setPortraitReady(true)} />
              <button type="button" className="tv-btn-brass tv-brass pf-edit" onClick={() => setEditing(true)}>
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M12 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm-7 19c0-4 3-7 7-7s7 3 7 7Z" />
                </svg>
                Personalizar personagem
              </button>
            </aside>
          )}
          <Torn amp={7} seed={88} className="tv-parch pf-sheet tv-drop">
            <i className="tv-stain" style={{ right: -40, top: -50, width: 160, height: 160, opacity: 0.5 }} />
            <header className="pf-head">
              {!desktop && (
                <span className="tv-avatar tv-brass pf-initial" aria-hidden>
                  {data.username.slice(0, 1).toUpperCase()}
                </span>
              )}
              <div>
                <div className="tv-kicker">Ficha do aventureiro</div>
                <h1>
                  {data.username}
                  <span className="pf-lock" title="O nome do perfil não pode ser mudado" aria-label="Nome fixo">
                    <svg viewBox="0 0 24 24" aria-hidden>
                      <path d="M7 10V7a5 5 0 0 1 10 0v3h1.5c.8 0 1.5.7 1.5 1.5v9c0 .8-.7 1.5-1.5 1.5h-13C4.7 22.5 4 21.8 4 21v-9.5C4 10.7 4.7 10 5.5 10Zm2.5 0h5V7a2.5 2.5 0 0 0-5 0Z" />
                    </svg>
                  </span>
                </h1>
                <p className="pf-since">
                  Nome fixo · na taverna desde <span suppressHydrationWarning>{mounted ? fmtDate(data.since) : ""}</span>
                </p>
              </div>
            </header>

            <dl className="pf-stats">
              <div>
                <dt>Rating</dt>
                <dd>{data.rating}</dd>
              </div>
              <div>
                <dt>Partidas</dt>
                <dd>{stats.games}</dd>
              </div>
              <div>
                <dt>Vitórias</dt>
                <dd>{stats.wins}</dd>
              </div>
              <div>
                <dt>Pódios</dt>
                <dd>{stats.podiums}</dd>
              </div>
              <div>
                <dt>Média</dt>
                <dd>{stats.avg === null ? "—" : `${stats.avg.toFixed(1).replace(".", ",")}º`}</dd>
              </div>
            </dl>

            <section className="pf-sec">
              <h2>Colocações</h2>
              {data.history.length ? (
                <ol className="pf-hist">
                  {data.history.map((r) => (
                    <HistoryItem key={r.id} r={r} mounted={mounted} />
                  ))}
                </ol>
              ) : (
                <p className="pf-empty">Nenhuma partida terminada ainda. Puxe uma cadeira numa mesa!</p>
              )}
            </section>

            <PasswordForm />
          </Torn>
        </div>
      </div>
      <div className="tv-lamp" aria-hidden />
      <Dust count={24} />
      <div className="tv-vignette" aria-hidden />
      <Link href="/lobby" className="tv-btn-brass tv-brass pf-back" inert={editing || undefined}>
        <Icon name="back" /> Taverna
      </Link>
      {editing && (
        <CharacterCreator
          initial={avatar}
          onClose={() => setEditing(false)}
          onSaved={(a) => {
            setAvatar(a);
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}

function HistoryItem({ r, mounted }: { r: HistoryRow; mounted: boolean }) {
  const medal = r.position === 1 ? "gold" : r.position === 2 ? "silver" : r.position === 3 ? "bronze" : "iron";
  return (
    <li className="pf-row">
      <span className={`pf-medal ${medal}`} aria-label={`${r.position}º lugar`}>
        {r.position}º
      </span>
      <span className="pf-what">
        <span className="pf-name">
          {r.ranked && <i className="pf-rk">Ranqueada</i>}
          {!r.ranked && r.name}
          {r.abandoned && <i className="pf-left">saiu</i>}
        </span>
        <span className="pf-sub" suppressHydrationWarning>
          {r.players} jogadores{r.bots ? ` · ${r.bots} ${r.bots === 1 ? "bot" : "bots"}` : ""}
          {mounted ? ` · ${when(r.at)}` : ""}
        </span>
      </span>
      <span className={`pf-delta ${r.delta === null ? "" : r.delta >= 0 ? "up" : "down"}`}>
        {r.delta === null ? "" : r.delta >= 0 ? `+${r.delta}` : `−${Math.abs(r.delta)}`}
      </span>
    </li>
  );
}

function PasswordForm() {
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (next !== again) return setMsg({ ok: false, text: "A confirmação não bate com a nova senha." });
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/perfil/senha", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ current: cur, next }),
    }).catch(() => null);
    const d = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) return setMsg({ ok: false, text: d.error ?? "Não foi possível trocar a senha." });
    setCur("");
    setNext("");
    setAgain("");
    setMsg({ ok: true, text: "Senha trocada. As outras sessões abertas foram encerradas." });
  };
  return (
    <form className="pf-sec pf-pass" onSubmit={submit}>
      <h2>Trocar senha</h2>
      <div className="pf-fields">
        <label>
          <span>Senha atual</span>
          <input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required />
        </label>
        <label>
          <span>Nova senha</span>
          <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={6} maxLength={100} required />
        </label>
        <label>
          <span>Repita a nova</span>
          <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" minLength={6} maxLength={100} required />
        </label>
      </div>
      <div className="pf-passrow">
        <p className={`pf-msg ${msg ? (msg.ok ? "ok" : "err") : ""}`} role="status">
          {msg?.text ?? "Pelo menos 6 caracteres."}
        </p>
        <button type="submit" className="tv-btn-brass tv-brass" disabled={busy}>
          {busy ? "Trocando…" : "Trocar senha"}
        </button>
      </div>
    </form>
  );
}

/** Retrato 3D do personagem (só no PC). Arraste para girar. */
function Portrait({ avatar, onReady }: { avatar: Avatar; onReady: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<AvatarStage | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "fail">("loading");
  const first = useRef({ avatar, onReady });
  useEffect(() => {
    let dead = false;
    let st: AvatarStage | null = null;
    const done = (s: "ok" | "fail") => {
      if (dead) return;
      setState(s);
      first.current.onReady();
    };
    import("../avatar/stage")
      .then(({ AvatarStage }) => {
        if (dead || !host.current) return;
        try {
          st = new AvatarStage(host.current, { zoom: false, barrel: false, tight: true });
        } catch {
          return done("fail");
        }
        stage.current = st;
        st.set(first.current.avatar);
        st.ready.then(
          () => done("ok"),
          () => done("fail"),
        );
      })
      .catch(() => done("fail"));
    return () => {
      dead = true;
      st?.dispose();
      stage.current = null;
    };
  }, []);
  useEffect(() => {
    stage.current?.set(avatar);
  }, [avatar]);
  return (
    <div className={`pf-portrait ${state}`}>
      <div ref={host} className="pf-canvas" title="Arraste para girar" />
      {state === "fail" && <p className="pf-nogl">Seu navegador não conseguiu desenhar o personagem 3D.</p>}
    </div>
  );
}
