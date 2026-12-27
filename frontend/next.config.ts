import type { NextConfig } from "next";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

// Allow a local node_modules link to reuse dependencies already on this machine.
// Normal checkouts with their own npm install require no extra filesystem roots.
const modulesPath = join(__dirname, "node_modules");
const sharedModules =
  existsSync(modulesPath) && realpathSync(modulesPath) !== modulesPath
    ? realpathSync(modulesPath)
    : undefined;

const config: NextConfig = {
  output: process.env.DOCKER_BUILD === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  devIndicators: false,
  experimental: sharedModules
    ? {
        turbopackAdditionalRoots: {
          sharedDependencies: { path: dirname(sharedModules) },
        },
      }
    : undefined,
};
export default config;
