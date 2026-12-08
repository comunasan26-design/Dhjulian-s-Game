"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AVATAR_DEFAULT, HAIR_COLORS, HAIR_LENGTHS, HEIGHT_MAX, HEIGHT_MIN, QUALITIES, SKINS, heightCm, sameAvatar, skinOf, type Avatar } from "@/lib/avatar";
import { skinForCode } from "@/lib/codes";
import { BONECA_MB } from "../avatar/boneca-arquivo";
import { BONECO_MB } from "../avatar/boneco-arquivo";
import { HAIR_RGB } from "../avatar/hair";
import { NOITE_MB } from "../avatar/noite-arquivo";
import { AvatarStage, type Focus } from "../avatar/stage";
import { LetterDialog } from "../tavern/Dialogs";

type Tab = "geral" | "rosto" | "corpo";
const TABS: { id: Tab; label: string }[] = [
  { id: "geral", label: "Geral" },
  { id: "rosto", label: "Rosto" },
  { id: "corpo", label: "Corpo" },
];

const IRIS: { name: string; rgb: [number, number, number] }[] = [
  { name: "Castanho escuro", rgb: [58, 36, 22] },
  { name: "Castanho", rgb: [92, 62, 38] },
  { name: "Mel", rgb: [150, 104, 44] },
  { name: "Âmbar", rgb: [196, 138, 30] },
  { name: "Verde", rgb: [74, 116, 62] },
  { name: "Esmeralda", rgb: [30, 140, 92] },
  { name: "Azul", rgb: [70, 118, 182] },
  { name: "Gelo", rgb: [150, 184, 206] },
  { name: "Cinza", rgb: [116, 128, 136] },
  { name: "Violeta", rgb: [118, 76, 160] },
  { name: "Rubi", rgb: [168, 28, 36] },
];

const hex = (c: readonly number[]) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const fromHex = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) || 0) as [number, number, number];
const hairHex = (i: number) => `#${HAIR_RGB[i].toString(16).padStart(6, "0")}`;
/** quanto pesa o modelo destas escolhas (MB) */
const sizeMb = (a: Avatar) => (a.female ? (skinOf(a) === 1 ? NOITE_MB : BONECA_MB) : BONECO_MB)[a.quality] ?? 0;
/** a carta do código: o tempo da animação de fechar (o mesmo do lobby) */
const LETTER_CLOSE_MS = 380;

function heightWord(cm: number): string {
  if (cm < 110) return "pequenino";
  if (cm < 150) return "baixinho";
  if (cm < 186) return "estatura comum";
  if (cm < 215) return "alto";
  if (cm < 260) return "gigante";
  return "colosso";
}

/** um personagem sorteado (a qualidade do modelo e o visual não são sorteados: ficam os escolhidos) */
function randomAvatar(quality: number, skin: number): Avatar {
  const r = Math.random;
  const female = r() < 0.5;
  // quase sempre gente comum; às vezes alguém bem pequeno ou um gigante
  const cm = r() < 0.15 ? HEIGHT_MIN + 10 + r() * (HEIGHT_MAX - HEIGHT_MIN - 20) : (female ? 152 : 162) + r() * 36;
  const mid = () => Math.round(30 + r() * 195);
  return {
    female,
    height: Math.round(cm - HEIGHT_MIN),
    hairColor: Math.floor(r() * HAIR_COLORS.length),
    hairLength: Math.floor(r() * HAIR_LENGTHS.length),
    monolid: r() < 0.3,
    iris: r() < 0.85 ? [...IRIS[Math.floor(r() * IRIS.length)].rgb] : [Math.floor(r() * 256), Math.floor(r() * 256), Math.floor(r() * 256)],
    elf: r() < 0.25,
    arm: mid(),
    bust: mid(),
    hip: mid(),
    waist: mid(),
    thigh: mid(),
    quality,
    skin,
  };
}

/**
 * Editor do personagem (estilo "criar um Sim"): o personagem 3D num tablado da taverna à esquerda e as escolhas
 * num painel de couro à direita. Tudo muda na hora; "Salvar" grava no perfil.
 */
export function CharacterCreator({ initial, onClose, onSaved }: { initial: Avatar; onClose: () => void; onSaved: (a: Avatar) => void }) {
  const [a, setA] = useState<Avatar>(initial);
  const [tab, setTab] = useState<Tab>("geral");
  const [view, setView] = useState<Focus>("corpo");
  const [state, setState] = useState<"loading" | "ok" | "fail">("loading");
  /** baixando o modelo de outra qualidade */
  const [fetching, setFetching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<AvatarStage | null>(null);
  const first = useRef(initial);
  const dirty = !sameAvatar(a, initial);
  /** a carta do código (botão "Código") */
  const [letter, setLetter] = useState<"closed" | "open" | "closing">("closed");
  const letterOpen = useRef(false);
  useEffect(() => {
    letterOpen.current = letter !== "closed";
  }, [letter]);
  // (o editor só existe no navegador: carregado sem SSR)
  const [vp, setVp] = useState(() => ({ w: innerWidth, h: innerHeight }));
  /** os visuais que este jogador já tem (o normal, o salvo e os liberados agora por código) */
  const [skins, setSkins] = useState<number[]>(() => [...new Set([0, initial.skin])]);

  useEffect(() => {
    let st: AvatarStage | null = null;
    let dead = false;
    try {
      st = new AvatarStage(host.current!, { onBusy: (b) => !dead && setFetching(b) });
    } catch {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setState("fail");
      return;
    }
    stage.current = st;
    st.set(first.current);
    st.ready.then(
      () => !dead && setState("ok"),
      () => !dead && setState("fail"),
    );
    return () => {
      dead = true;
      st?.dispose();
      stage.current = null;
    };
  }, []);
  useEffect(() => {
    stage.current?.set(a);
  }, [a]);
  useEffect(() => {
    stage.current?.setFocus(view);
  }, [view]);

  const set = (patch: Partial<Avatar>) => {
    setErr(null);
    setA((p) => ({ ...p, ...patch }));
  };
  const pickTab = (t: Tab) => {
    setTab(t);
    setView(t === "rosto" ? "rosto" : "corpo");
  };
  const cancel = () => {
    if (busy) return;
    if (dirty && !confirm("Descartar as mudanças no personagem?")) return;
    onClose();
  };
  const cancelRef = useRef(cancel);
  useEffect(() => {
    cancelRef.current = cancel;
  });
  useEffect(() => {
    // (com a carta aberta, o Esc fecha só ela)
    const key = (e: KeyboardEvent) => e.key === "Escape" && !letterOpen.current && cancelRef.current();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    const size = () => setVp({ w: innerWidth, h: innerHeight });
    addEventListener("resize", size);
    return () => removeEventListener("resize", size);
  }, []);
  const closeLetter = () => {
    setLetter((l) => (l === "open" ? "closing" : l));
    setTimeout(() => setLetter("closed"), LETTER_CLOSE_MS);
  };
  /** a carta carimbada: o código libera um visual (o modelo dele já começa a baixar) */
  const redeem = async (code: string): Promise<true | string> => {
    const skin = await skinForCode(code);
    if (skin === undefined) return "este navegador não consegue conferir o código aqui";
    if (skin === null) return "esse código não existe";
    const sk = SKINS[skin];
    if (sk.female !== null && sk.female !== a.female) return `esse código é de um visual ${sk.female ? "feminino" : "masculino"}: troque o sexo na aba Geral`;
    setSkins((l) => (l.includes(skin) ? l : [...l, skin]));
    set({ skin });
    return true;
  };
  const save = async () => {
    if (busy) return;
    if (!dirty) return onClose();
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/perfil/avatar", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ avatar: a }),
    }).catch(() => null);
    const d = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) return setErr(d.error ?? "Não foi possível salvar.");
    onSaved(a);
  };

  const cm = heightCm(a);
  const irisPreset = IRIS.find((i) => i.rgb.every((v, k) => v === a.iris[k]));
  return (
    <div className="pf-cc" role="dialog" aria-modal="true" aria-label="Personalizar personagem">
      <div className="pf-cc-view">
        <div ref={host} className="pf-cc-canvas" />
        {(state === "loading" || (state === "ok" && fetching)) && (
          <div className="pf-cc-load" aria-label="Carregando o personagem">
            <i className="pf-spin" />
          </div>
        )}
        {state === "fail" && <p className="pf-cc-load">Seu navegador não conseguiu desenhar o personagem 3D.</p>}
        <div className="pf-cc-height" aria-live="polite">
          <b>{cm}</b> cm<span>{heightWord(cm)}</span>
        </div>
        <div className="pf-cc-cam">
          <button type="button" className="tv-btn-icon tv-brass" onClick={() => stage.current?.turn(-0.9)} aria-label="Girar para a esquerda" title="Girar">
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M7.1 8.5A7 7 0 1 1 5 13H2.6a9.4 9.4 0 1 0 2.8-6.2L3 4.4V11h6.6Z" />
            </svg>
          </button>
          <div className="pf-seg dark" role="radiogroup" aria-label="Câmera">
            {(["corpo", "rosto"] as const).map((f) => (
              <button key={f} type="button" role="radio" aria-checked={view === f} className={view === f ? "on" : ""} onClick={() => setView(f)}>
                {f === "corpo" ? "Corpo" : "Rosto"}
              </button>
            ))}
          </div>
          <button type="button" className="tv-btn-icon tv-brass" onClick={() => stage.current?.turn(0.9)} aria-label="Girar para a direita" title="Girar">
            <svg viewBox="0 0 24 24" aria-hidden style={{ transform: "scaleX(-1)" }}>
              <path d="M7.1 8.5A7 7 0 1 1 5 13H2.6a9.4 9.4 0 1 0 2.8-6.2L3 4.4V11h6.6Z" />
            </svg>
          </button>
        </div>
        <p className="pf-cc-tip">Arraste para girar · role para aproximar</p>
      </div>

      <aside className="pf-cc-panel tv-leather">
        <header>
          <div className="pf-cc-kicker">Personagem</div>
          <h2>Quem senta à mesa?</h2>
        </header>
        <nav className="pf-cc-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : ""} onClick={() => pickTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="pf-cc-body" role="tabpanel">
          {tab === "geral" && (
            <>
              <Field label="Sexo">
                <Seg
                  value={a.female ? 1 : 0}
                  options={["Masculino", "Feminino"]}
                  onChange={(v) => set({ female: v === 1 })}
                />
              </Field>
              <Field label="Altura" value={`${cm} cm`}>
                <Range value={a.height} max={HEIGHT_MAX - HEIGHT_MIN} onChange={(v) => set({ height: v })} lo={`${HEIGHT_MIN} cm`} hi={`${HEIGHT_MAX} cm`} label="Altura" />
              </Field>
              <p className="pf-cc-note">O barril ao lado tem 90 cm.</p>
              {skins.length > 1 && (
                <>
                  <Field label="Visual" value={SKINS[a.skin]?.name}>
                    <Seg value={skins.indexOf(a.skin)} options={skins.map((i) => SKINS[i].name)} onChange={(v) => set({ skin: skins[v] })} />
                  </Field>
                  {SKINS[a.skin]?.female != null && SKINS[a.skin].female !== a.female && (
                    <p className="pf-cc-note">
                      O visual {SKINS[a.skin].name} aparece no personagem {SKINS[a.skin].female ? "feminino" : "masculino"}.
                    </p>
                  )}
                </>
              )}
              <Field label="Qualidade" value={`${sizeMb(a).toLocaleString("pt-BR")} MB`}>
                <Seg value={a.quality} options={[...QUALITIES]} onChange={(v) => set({ quality: v })} />
              </Field>
              <p className="pf-cc-note">Mais qualidade, mais detalhes no corpo, no rosto e no cabelo, mas o modelo pesa mais para baixar e desenhar.</p>
            </>
          )}
          {tab === "rosto" && (
            <>
              <Field label="Cor do cabelo" value={HAIR_COLORS[a.hairColor]}>
                <div className="pf-sws" role="radiogroup" aria-label="Cor do cabelo">
                  {HAIR_COLORS.map((n, i) => (
                    <button
                      key={n}
                      type="button"
                      role="radio"
                      aria-checked={a.hairColor === i}
                      aria-label={n}
                      title={n}
                      className={`pf-sw hair ${a.hairColor === i ? "on" : ""}`}
                      style={{ "--c": hairHex(i) } as React.CSSProperties}
                      onClick={() => set({ hairColor: i })}
                    />
                  ))}
                </div>
              </Field>
              {a.female && SKINS[skinOf(a)].hairLength ? (
                <Field label="Tamanho do cabelo">
                  <Seg value={a.hairLength} options={[...HAIR_LENGTHS]} onChange={(v) => set({ hairLength: v })} />
                </Field>
              ) : a.female ? (
                <p className="pf-cc-note">O tamanho do cabelo não muda no visual {SKINS[skinOf(a)].name}.</p>
              ) : (
                <p className="pf-cc-note">O tamanho do cabelo muda na personagem feminina.</p>
              )}
              <Field label="Olhos">
                <Seg value={a.monolid ? 1 : 0} options={["Pálpebra dupla", "Monólidos"]} onChange={(v) => set({ monolid: v === 1 })} />
              </Field>
              <Field label="Cor dos olhos" value={irisPreset?.name ?? hex(a.iris).toUpperCase()}>
                <div className="pf-sws" role="radiogroup" aria-label="Cor dos olhos">
                  {IRIS.map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      role="radio"
                      aria-checked={irisPreset === c}
                      aria-label={c.name}
                      title={c.name}
                      className={`pf-sw iris ${irisPreset === c ? "on" : ""}`}
                      style={{ "--c": hex(c.rgb) } as React.CSSProperties}
                      onClick={() => set({ iris: [...c.rgb] })}
                    />
                  ))}
                  <label className={`pf-sw custom ${irisPreset ? "" : "on"}`} title="Outra cor">
                    <input type="color" value={hex(a.iris)} onChange={(e) => set({ iris: fromHex(e.target.value) })} aria-label="Outra cor dos olhos" />
                  </label>
                </div>
              </Field>
              <Field label="Orelhas">
                <Seg value={a.elf ? 1 : 0} options={["Normais", "Élficas"]} onChange={(v) => set({ elf: v === 1 })} />
              </Field>
            </>
          )}
          {tab === "corpo" &&
            (a.female ? (
              <>
                <Field label="Busto">
                  <Range value={a.bust} onChange={(v) => set({ bust: v })} lo="pequeno" hi="grande" label="Busto" />
                </Field>
                <Field label="Quadril">
                  <Range value={a.hip} onChange={(v) => set({ hip: v })} lo="estreito" hi="largo" label="Quadril" />
                </Field>
                <Field label="Cintura">
                  <Range value={a.waist} onChange={(v) => set({ waist: v })} lo="fina" hi="larga" label="Cintura" />
                </Field>
                <Field label="Coxas">
                  <Range value={a.thigh} onChange={(v) => set({ thigh: v })} lo="finas" hi="grossas" label="Coxas" />
                </Field>
              </>
            ) : (
              <>
                <Field label="Braços">
                  <Range value={a.arm} onChange={(v) => set({ arm: v })} lo="finos" hi="fortes" label="Braços" />
                </Field>
                <p className="pf-cc-note">Busto, quadril, cintura e coxas aparecem no personagem feminino.</p>
              </>
            ))}
        </div>
        <footer className="pf-cc-foot">
          <div className="pf-cc-row">
            <button type="button" className="pf-cc-link" onClick={() => set(randomAvatar(a.quality, a.skin))}>
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm2.5 3a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm9 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm-4.5 4.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM7.5 15a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm9 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z" />
              </svg>
              Aleatório
            </button>
            <button type="button" className="pf-cc-link" onClick={() => set({ ...AVATAR_DEFAULT, iris: [...AVATAR_DEFAULT.iris], quality: a.quality })}>
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="M12 4a8 8 0 1 1-7.7 10h2.1A6 6 0 1 0 12 6v3L7.5 5 12 1Z" />
              </svg>
              Padrão
            </button>
            <button type="button" className="pf-cc-link" onClick={() => setLetter("open")} title="Usar um código">
              <svg viewBox="0 0 24 24" aria-hidden className="pf-cc-letter">
                <rect x="3" y="5.5" width="18" height="13" rx="1.5" />
                <path d="m3.6 6.4 8.4 6.4 8.4-6.4" />
                <circle cx="12" cy="13.6" r="2.4" />
              </svg>
              Código
            </button>
          </div>
          {err && (
            <p className="pf-cc-err" role="alert">
              {err}
            </p>
          )}
          <div className="pf-cc-row">
            <button type="button" className="pf-cc-cancel" onClick={cancel} disabled={busy}>
              Cancelar
            </button>
            <button type="button" className="tv-btn-brass tv-brass pf-cc-save" onClick={save} disabled={busy}>
              {busy ? "Salvando…" : "Salvar"}
            </button>
          </div>
        </footer>
      </aside>
      {letter !== "closed" && (
        <LetterDialog kind="personagem" vp={vp} closing={letter === "closing"} onClose={closeLetter} onJoin={redeem} onEnter={closeLetter} />
      )}
    </div>
  );
}

function Field({ label, value, children }: { label: string; value?: string; children: ReactNode }) {
  return (
    <div className="pf-cc-field">
      <div className="lbl">
        <span>{label}</span>
        {value && <em>{value}</em>}
      </div>
      {children}
    </div>
  );
}

function Seg({ value, options, onChange }: { value: number; options: string[]; onChange: (v: number) => void }) {
  return (
    <div className="pf-seg" role="radiogroup">
      {options.map((o, i) => (
        <button key={o} type="button" role="radio" aria-checked={value === i} className={value === i ? "on" : ""} onClick={() => onChange(i)}>
          {o}
        </button>
      ))}
    </div>
  );
}

function Range({ value, max = 255, onChange, lo, hi, label }: { value: number; max?: number; onChange: (v: number) => void; lo: string; hi: string; label: string }) {
  return (
    <div className="pf-range">
      <input
        type="range"
        min={0}
        max={max}
        step={1}
        value={value}
        aria-label={label}
        style={{ "--p": `${(value / max) * 100}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <div className="ends">
        <span>{lo}</span>
        <span>{hi}</span>
      </div>
    </div>
  );
}
