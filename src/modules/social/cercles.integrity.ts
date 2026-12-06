import type { GroupPorts } from "./groups.integrity";

// What the Cercles take of the others, passed explicitly (never defaulted).
export interface CerclePorts extends GroupPorts {
  // How many Cercles a member may create (the administrators' setting).
  quota: () => Promise<number>;
}
