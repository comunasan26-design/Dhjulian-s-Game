"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { engine } from "@/lib/audio/sound";
import { skillName } from "../SkillSelect";
import { Icon, PosterEmblem, Quill, Torn, WaxSeal } from "./Art";
import { Sinete3D } from "./Sinete3D";
import { hashSeed } from "./art";

type Vp = { w: number; h: number };

function useEsc(onClose: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
}

/** combinado entre o cartaz pregado e a sala de espera (sessionStorage) */
export const PIN_KEY = "dg_pinned_room";
export interface PinHandoff {
  code: string;
  name: string;
  host: string;
  seats: number;
  skill: number;
  at: number;
}

const MIN_SEATS = 2;
const MAX_SEATS = 9;

/** Cartaz em branco para preencher e pregar na parede (criar mesa). */
export function CreateTableDialog({
  username,
  vp,
  closing,
  onClose,
  onCreated,
}: {
  username: string;
  vp: Vp;
  /** a janela está saindo (anima e some) */
  closing: boolean;
  onClose: () => void;
  /** a mesa foi criada: o lobby escurece e vai para a sala */
  onCreated: (code: string) => void;
}) {
  const [name, setName] = useState("");
  const [seats, setSeats] = useState(6);
  const [skill, setSkill] = useState(20);
  const [busy, setBusy] = useState(false);
  /** código da mesa depois de pregada */
  const [pinned, setPinned] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEsc(onClose);

  const W = 480, H = 800;
  const s = Math.min(vp.w / W, (vp.h - 70) / H, 1.25);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, maxPlayers: seats, botSkill: skill }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) {
      setBusy(false);
      return setErr(data.error ?? "Não foi possível criar a mesa.");
    }
    engine.sfx("stamp");
    setPinned(data.code);
    // a sala de espera continua deste mesmo cartaz: deixa o que ela precisa para o primeiro quadro
    try {
      sessionStorage.setItem(PIN_KEY, JSON.stringify({ code: data.code, name: name.trim() || `Mesa de ${username}`, host: username, seats, skill, at: Date.now() } satisfies PinHandoff));
    } catch {
      // sem sessionStorage a sala só demora um instante a mais para aparecer
    }
    // o prego bate, o carimbo da mesa marca o cartaz e a sala de espera assume no mesmo lugar
    setTimeout(() => onCreated(data.code), 650);
  }

  return (
    <>
      <div className={`tv-modal wallbg ${closing ? "closing" : ""}`} role="dialog" aria-modal="true" aria-label="Criar uma mesa">
        <div className="tv-dlgbox" style={{ width: W, height: H, transform: `translate(${(vp.w - W * s) / 2}px, ${Math.max(0, (vp.h - 70 - H * s) / 2)}px) scale(${s})` }}>
          <form className="tv-dlgcol" onSubmit={create}>
            <div className={`tv-newposter ${pinned ? "pinned" : ""}`}>
              <i className="tv-paste" />
              <Torn amp={3} seed={77} className="tv-bill tv-poster">
                <div className="ink">
                  <div className="kick">{skill >= 25 ? "Desafio" : "Procuram-se"}</div>
                  <div className="rule" />
                  <div className="emb" key={pinned ?? "draft"}>
                    <PosterEmblem kind={hashSeed(pinned ?? (name.trim() || username))} />
                  </div>
                </div>
                <input
                  className="title"
                  value={name}
                  maxLength={40}
                  placeholder={`Mesa de ${username}`}
                  onChange={(e) => setName(e.target.value)}
                  readOnly={!!pinned}
                  aria-label="Nome da mesa"
                  autoComplete="off"
                />
                <div className="by">mesa de {username}</div>
                <div className="row">
                  <span>Lugares</span>
                  <span className="tv-step">
                    <button type="button" className="tv-brass" onClick={() => setSeats(Math.max(MIN_SEATS, seats - 1))} disabled={seats <= MIN_SEATS} aria-label="Menos lugares">
                      −
                    </button>
                    <span className="val">{seats}</span>
                    <button type="button" className="tv-brass" onClick={() => setSeats(Math.min(MAX_SEATS, seats + 1))} disabled={seats >= MAX_SEATS} aria-label="Mais lugares">
                      +
                    </button>
                  </span>
                </div>
                <div className="row">
                  <span>Bots</span>
                  <span className="val">
                    nv. {skill} · {skillName(skill)}
                  </span>
                </div>
                <input type="range" className="tv-range" min={1} max={30} step={1} value={skill} onChange={(e) => setSkill(Number(e.target.value))} aria-label="Dificuldade dos bots" />
                <ul className="tv-signs" aria-label="Quem já sentou">
                  <li className="me host">{username}</li>
                </ul>
                {pinned && <span className="tv-codestamp in">Mesa {pinned}</span>}
              </Torn>
              <div className="tv-tabs" aria-hidden>
                {Array.from({ length: seats }, (_, i) => (
                  <Torn key={i} amp={2} seed={80 + i} className={`tv-tab tv-bill ${i === 0 ? "gone" : ""}`}>
                    {i > 0 && (
                      <>
                        <Icon name="pawn" />
                        <span>sentar</span>
                      </>
                    )}
                  </Torn>
                ))}
              </div>
              <i className="tv-nail" style={{ left: "50%", top: 6, marginLeft: -4 }} />
            </div>
            <button type="submit" className="tv-btn-brass tv-brass tv-pin-btn" disabled={busy}>
              {pinned ? "Pregado!" : busy ? "Pregando…" : "Pregar na parede"}
            </button>
          </form>
        </div>
      </div>
      <button type="button" className={`tv-back tv-btn-icon tv-brass ${closing ? "closing" : ""}`} onClick={onClose} aria-label="Voltar" title="Voltar (Esc)">
        <Icon name="back" />
      </button>
      <div className={`tv-hint ${err ? "err" : ""} ${closing ? "closing" : ""}`} role={err ? "alert" : undefined}>
        {err ?? (pinned ? "pregado! abrindo a mesa…" : "preencha o cartaz e pregue na parede")}
      </div>
    </>
  );
}

type Phase = "write" | "stamping" | "sealed" | "sent" | "bad";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * O que a carta pede: o código de uma mesa (5 letras) ou um código do editor de personagem (12 letras, que liberam
 * visuais). Para cada um: o campo do código dentro do envelope (mesmas medidas do CSS .tv-hand e .tv-bigenv.long
 * .tv-hand), o espaçamento entre as letras (o que sobra depois da última: 0,14em de 72px; 0,1em de 44px), a altura da
 * linha de escrita, onde a ponta da pena encosta, a linha do remetente no desenho e os textos.
 */
const LETTERS = {
  mesa: {
    length: 5,
    hand: { left: 230, top: 384 },
    spacing: 10,
    nibY: 62,
    line: "M250 458 H550",
    long: false,
    label: "Entrar numa mesa com o código",
    field: "Código da mesa",
    under: "código da mesa",
    write: "escreva o código da mesa como remetente e carimbe o selo",
    sent: (code: string) => `carta enviada · entrando na mesa ${code}…`,
    seal: (code: string) => `DHJULIAN'S GAME · MESA ${code} ·`,
    stamp: "Carimbar o selo e entrar na mesa",
  },
  personagem: {
    length: 12,
    hand: { left: 90, top: 384 },
    spacing: 4,
    nibY: 56,
    line: "M110 458 H690",
    long: true,
    label: "Usar um código no personagem",
    field: "Código",
    under: "código do personagem",
    write: "escreva o código como remetente e carimbe o selo",
    sent: () => "carta enviada · código aceito!",
    seal: () => "DHJULIAN'S GAME · CÓDIGO ·",
    stamp: "Carimbar o selo e usar o código",
  },
};
export type LetterKind = keyof typeof LETTERS;
/** ponta da pena dentro do desenho de 420x420 */
const NIB = { x: 100, y: 412 };
/** o sinete encosta na cera nesse instante da animação (30% de 1,25 s) */
const IMPACT_MS = 375;
const STAMP_MS = 1300;
/** respingos de cera em volta do selo: ângulo (graus), distância e tamanho */
const FLECKS: [number, number, number][] = [
  [-20, 96, 7],
  [28, 104, 5],
  [75, 92, 6],
  [130, 100, 4],
  [168, 94, 6],
  [215, 106, 5],
  [262, 98, 4],
  [310, 102, 6],
];

/**
 * Carta de perto: o jogador escreve o código da mesa (ou, no editor de personagem, um código de 12 letras) como
 * remetente e carimba o selo de cera com o sinete.
 * A pena acompanha a ponta do texto e rabisca a cada letra; o carimbo tem preparo, batida (a cera espirra
 * e o envelope tranca), balanço, subida com brilho e o sinete é posto de lado; se entrou, a carta voa.
 * onJoin devolve true (entrou, ou o código valeu) ou a mensagem de erro; onEnter vem depois da animação.
 */
export function LetterDialog({
  vp,
  closing,
  onClose,
  onJoin,
  onEnter,
  kind = "mesa",
}: {
  vp: Vp;
  closing: boolean;
  onClose: () => void;
  onJoin: (code: string) => Promise<true | string>;
  onEnter: (code: string) => void;
  kind?: LetterKind;
}) {
  const L = LETTERS[kind];
  const [code, setCode] = useState("");
  const [sealed, setSealed] = useState("");
  const [phase, setPhase] = useState<Phase>("write");
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const ink = useRef<HTMLSpanElement>(null);
  const pen = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEsc(onClose);
  useEffect(() => {
    alive.current = true;
    input.current?.focus({ preventScroll: true });
    return () => {
      alive.current = false;
    };
  }, []);

  // a ponta da pena vai para o fim do texto (medido no espelho, que tem a mesma fonte do campo)
  useLayoutEffect(() => {
    const place = () => {
      const t = ink.current, p = pen.current;
      if (!t || !p) return;
      const end = t.offsetLeft + t.offsetWidth - (t.textContent ? L.spacing : 0);
      p.style.translate = `${L.hand.left + end + 2 - NIB.x}px ${L.hand.top + L.nibY - NIB.y}px`;
    };
    place();
    void document.fonts?.ready.then(place);
  }, [code, L]);

  // caixa de 1000x740; em telas estreitas corta as bordas e mantém o envelope inteiro
  const W = 1000, H = 740;
  const s = Math.min(vp.w / 860, (vp.h - 60) / H, 1.3);
  const ready = code.length === L.length && phase === "write";

  async function stamp() {
    if (!ready) {
      if (phase === "write") input.current?.focus();
      return;
    }
    setErr(null);
    setSealed(code);
    setPhase("stamping");
    setTimeout(() => {
      engine.sfx("stamp");
      setPhase((p) => (p === "stamping" ? "sealed" : p));
    }, IMPACT_MS);
    const [res] = await Promise.all([onJoin(code), wait(STAMP_MS)]);
    if (!alive.current) return;
    if (res === true) {
      engine.sfx("paper");
      setPhase("sent");
      await wait(560);
      if (alive.current) onEnter(code);
      return;
    }
    setErr(res);
    setPhase("bad");
    await wait(1100);
    if (!alive.current) return;
    setPhase("write");
    input.current?.focus();
  }

  const stamped = phase === "sealed" || phase === "sent" || phase === "bad";
  const pressing = phase === "stamping" || phase === "sealed";
  const hint =
    err ??
    (phase === "sent" ? L.sent(sealed) : phase !== "write" ? "selando a carta…" : code.length < L.length ? L.write : "agora carimbe o selo com o sinete");

  return (
    <>
      <div className={`tv-modal woodbg ${closing ? "closing" : ""}`} role="dialog" aria-modal="true" aria-label={L.label}>
        <div className="tv-dlgbox" style={{ width: W, height: H, transform: `translate(${vp.w / 2 - 500 * s}px, ${Math.max(0, (vp.h - 60 - H * s) / 2)}px) scale(${s})` }}>
          <i className="tv-stain" style={{ left: -10, top: 560, width: 190, height: 190, opacity: 0.55 }} />
          <div className="tv-waxstick" style={{ left: 800, top: 690 }} />
          <div className="tv-envin">
            <div className={`tv-bigenv ${L.long ? "long" : ""} ${phase === "sealed" || phase === "bad" ? "jolt" : ""} ${phase === "sent" ? "sent" : ""}`}>
              <div className="sh" />
              <div className="paper" />
              <svg className="lines" viewBox="0 0 800 510" width="800" height="510" aria-hidden>
                <path d="M0 510 L400 252 L800 510" fill="rgba(255,240,210,.06)" stroke="rgba(50,25,5,.5)" strokeWidth="2" />
                <path d="M2 514 L400 258 L798 514" fill="none" stroke="rgba(0,0,0,.16)" strokeWidth="5" />
                <text x="400" y="372" textAnchor="middle" style={{ fontFamily: "var(--tv-cinzel), Georgia, serif" }} fontWeight="700" fontSize="22" letterSpacing="6" fill="rgba(60,30,8,.8)">
                  REMETENTE
                </text>
                <path d={L.line} stroke="rgba(60,30,8,.6)" strokeWidth="2" />
                <text x="400" y="486" textAnchor="middle" style={{ fontFamily: "var(--tv-fell), Georgia, serif" }} fontStyle="italic" fontSize="17" fill="rgba(60,30,8,.6)">
                  {L.under}
                </text>
              </svg>
              {/* o texto visível é este espelho (cada letra aparece como tinta); o campo de verdade fica por cima, transparente */}
              <div className="tv-ink" aria-hidden>
                <span ref={ink}>
                  {[...code].map((c, i) => (
                    <span key={i} className="ch">
                      {c}
                    </span>
                  ))}
                </span>
              </div>
              <input
                ref={input}
                className="tv-hand"
                value={code}
                onChange={(e) => {
                  setErr(null);
                  setCode(
                    e.target.value
                      .toUpperCase()
                      .replace(/[^A-Z0-9]/g, "")
                      .slice(0, L.length),
                  );
                }}
                onKeyDown={(e) => e.key === "Enter" && void stamp()}
                placeholder={"·".repeat(L.length)}
                maxLength={L.length}
                disabled={phase !== "write"}
                aria-label={L.field}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                enterKeyHint="send"
              />
              <div className="flapwrap">
                <i />
              </div>
              <div className={`tv-seat ${pressing ? "pressing" : ""} ${phase === "bad" ? "bad" : ""}`}>
                <i className="tv-stamp-shadow" />
                {stamped ? (
                  <>
                    <i className="tv-puff" />
                    {FLECKS.map(([a, d, z], i) => (
                      <i key={i} className="tv-fleck" style={{ "--a": `${a}deg`, "--d": `${d}px`, "--z": `${z}px`, animationDelay: `${i * 12}ms` } as React.CSSProperties} />
                    ))}
                    <WaxSeal key={sealed} className="pressed" size={160} icon="tv-i-key" text={L.seal(sealed)} seed={21} />
                    <i className="tv-glint" />
                  </>
                ) : (
                  <WaxSeal size={150} plain seed={21} baked="seal-letter-plain" />
                )}
              </div>
              <div ref={pen} className={`tv-pen ${phase !== "write" || code.length === L.length ? "away" : ""}`}>
                <span key={code.length} className={code ? "scribble" : ""}>
                  <Quill />
                </span>
              </div>
            </div>
          </div>
          <div className="tv-sinwrap">
            <button type="button" className="tv-sinete-btn" onClick={() => void stamp()} disabled={!ready} aria-label={L.stamp} title={ready ? "Carimbar o selo" : "Escreva o código primeiro"} />
            <Sinete3D className={`tv-sinete ${pressing ? "stamping" : phase === "sent" || phase === "bad" ? "done" : ""}`} />
          </div>
        </div>
      </div>
      <button type="button" className={`tv-back tv-btn-icon tv-brass ${closing ? "closing" : ""}`} onClick={onClose} aria-label="Voltar" title="Voltar (Esc)">
        <Icon name="back" />
      </button>
      <div className={`tv-hint ${err ? "err" : ""} ${closing ? "closing" : ""}`} role={err ? "alert" : undefined} aria-live="polite">
        {hint}
      </div>
    </>
  );
}
