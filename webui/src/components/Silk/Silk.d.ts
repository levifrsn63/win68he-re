import type { FC } from "react";

export interface SilkProps {
  speed?: number;
  scale?: number;
  color?: string;
  noiseIntensity?: number;
  rotation?: number;
  dpr?: number;
  className?: string;
  style?: React.CSSProperties;
}

declare const Silk: FC<SilkProps>;
export default Silk;
