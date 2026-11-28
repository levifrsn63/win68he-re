import type { FC } from "react";

export interface AuroraProps {
  colorStops?: string[];
  amplitude?: number;
  blend?: number;
  speed?: number;
  height?: number;
  className?: string;
  style?: React.CSSProperties;
}

declare const Aurora: FC<AuroraProps>;
export default Aurora;
