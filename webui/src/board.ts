import { useEffect, useRef } from "react";
import type { KeyboardProps } from "./components/Keyboard3D";

export type BoardProps = Omit<KeyboardProps, "showcase" | "onUnavailable" | "source" | "pose">;

/** What the current tab wants the shared board to show. Read every frame, so no re-render is needed. */
export const board: { cur: BoardProps } = { cur: {} };

export function useBoard(p: BoardProps) {
  board.cur = p;
  const mine = useRef(p);
  mine.current = p;
  useEffect(() => {
    board.cur = mine.current;
    return () => { if (board.cur === mine.current) board.cur = {}; };
  }, []);
}
