import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import Keyboard from "./Keyboard";
import type { KeyboardProps } from "./Keyboard3D";
import type { DeviceState } from "../hid";
import { useLedPreview } from "../useLedPreview";
import { board } from "../board";
import { getLive } from "../live";

const Keyboard3D = lazy(() => import("./Keyboard3D"));

export type Pose = { yaw: number; pitch: number };

/** The one board of the configurator: mounted once, fed by whichever tab is open, eased to that tab's angle. */
export default function Board({ light, colors, pose }: Pick<DeviceState, "light" | "colors"> & { pose: Pose }) {
  const [flat, setFlat] = useState(false);
  const leds = useLedPreview(light, colors);
  const ledsRef = useRef(leds);
  ledsRef.current = leds;
  const poseRef = useRef(pose);
  poseRef.current = pose;

  const source = useMemo(() => (): KeyboardProps => {
    const p = board.cur, live = getLive();
    return {
      ...p,
      pose: poseRef.current,
      fill: p.fill ?? ((i) => (live ? live.travel[i] / 255 : 0)),
      active: p.active ?? ((i) => !!live?.down[i]),
      color: (i) => p.color?.(i) ?? ledsRef.current[i],
    };
  }, []);

  // the flat fallback is plain React: refresh it a few times a second
  const [, tick] = useState(0);
  useEffect(() => {
    if (!flat) return;
    const id = setInterval(() => tick((n) => n + 1), 60);
    return () => clearInterval(id);
  }, [flat]);

  return (
    <div className="stage board-stage">
      {flat ? <Keyboard {...source()} /> : (
        <Suspense fallback={<div className="kb3d" />}>
          <Keyboard3D source={source} aspect={0.3} onUnavailable={() => setFlat(true)} />
        </Suspense>
      )}
    </div>
  );
}
