"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PIN_KEY, type PinHandoff } from "../tavern/Dialogs";
import type { RoomInfo } from "./types";
import { Board } from "../game/Board";
import { Button } from "../ui/Button";
import { useRoom } from "./useRoom";
import { WaitingRoom } from "./WaitingRoom";
import { RankedResult } from "../ranked/RankedResult";
import { useVeilHold } from "../PageVeil";
import { SALA_DEBUG } from "../sala3d/codigo";
import { Sala3D } from "../sala3d/Sala3D";

/** o cartaz acabou de ser pregado nesta mesa (até alguns segundos atrás) */
function readPin(code: string): PinHandoff | null {
  try {
    const raw = sessionStorage.getItem(PIN_KEY);
    const pin = raw ? (JSON.parse(raw) as PinHandoff) : null;
    return pin && pin.code === code && Date.now() - pin.at < 15000 ? pin : null;
  } catch {
    return null;
  }
}
const noSub = () => () => {};

export function RoomClient({ code, meId }: { code: string; meId: string }) {
  const { payload, needsJoin, fatal, toast, setToast, conn, busy, act, act3d, roomCall } = useRoom(code);
  // a sala de depuração 3D se acha só pelo código: quem chega já entra (se ainda não começou)
  const debug = code === SALA_DEBUG;
  const autoJoin = useRef(false);
  const [joinFailed, setJoinFailed] = useState(false);
  useEffect(() => {
    if (!debug || !needsJoin || autoJoin.current) return;
    autoJoin.current = true;
    void roomCall("join").then((ok) => setJoinFailed(!ok));
  }, [debug, needsJoin, roomCall]);
  // vindo do cartaz recém-pregado: a sala de espera aparece no mesmo lugar, já com o que se sabe da mesa
  const pinRaw = useSyncExternalStore(
    noSub,
    () => {
      const p = readPin(code);
      return p ? JSON.stringify(p) : "";
    },
    () => "",
  );
  const pin = pinRaw ? (JSON.parse(pinRaw) as PinHandoff) : null;
  // uma vez chegado pelo cartaz, continua assim (a cortina não deve aparecer depois)
  const [latched, setLatched] = useState(false);
  if (pin && !latched) setLatched(true);
  const arrived = latched || !!pin;
  // a mesa aparece já com o estado do servidor (quem chega pelo cartaz já vê a sala de espera)
  useVeilHold(!fatal && !needsJoin && !payload && !arrived);
  const draft: RoomInfo | null = pin
    ? {
        code,
        name: pin.name,
        status: "LOBBY",
        hostId: meId,
        maxPlayers: pin.seats,
        bots: 0,
        botSkill: pin.skill,
        ranked: false,
        version: 0,
        players: [{ id: meId, username: pin.host, seat: 0, online: true }],
      }
    : null;

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast, setToast]);

  let content: React.ReactNode;
  if (fatal) {
    content = (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
        <p className="text-lg">{fatal}</p>
        <Link href="/lobby" className="text-gold underline">
          Voltar ao lobby
        </Link>
      </main>
    );
  } else if (needsJoin && debug && !joinFailed) {
    content = <WaitingRoom room={null} meId={meId} busy={busy} roomCall={roomCall} />;
  } else if (needsJoin) {
    content = (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
        <p className="text-lg">Você ainda não está na sala {code}.</p>
        <Button variant="primary" size="lg" disabled={busy} onClick={() => roomCall("join")}>
          Entrar na sala
        </Button>
        <Link href="/lobby" className="text-sm text-muted underline">
          Voltar ao lobby
        </Link>
      </main>
    );
  } else if (!payload) {
    content = <WaitingRoom room={draft} meId={meId} busy={busy} roomCall={roomCall} arrived={arrived} />;
  } else if (payload.mesa3d) {
    content = <Sala3D mesa={payload.mesa3d} meId={meId} act3d={act3d} sair={() => roomCall("leave")} />;
  } else if (!payload.game) {
    content = <WaitingRoom room={payload.room} meId={meId} busy={busy} roomCall={roomCall} arrived={arrived} />;
  } else {
    content = <Board view={payload.game} roomName={payload.room.name} code={payload.room.code} conn={conn} busy={busy} act={act} />;
  }

  return (
    <>
      {content}
      {payload?.room.ranked && payload.game?.phase === "FINISHED" && <RankedResult code={payload.room.code} />}
      {toast && (
        <div className="fixed left-1/2 top-3 z-[60] max-w-[90vw] -translate-x-1/2 rounded-lg border border-blood bg-panel px-4 py-2 text-sm text-red-200 shadow-xl">
          {toast}
        </div>
      )}
    </>
  );
}
