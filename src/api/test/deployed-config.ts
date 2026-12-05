import config from "../cloudflare.config";

/**
 * The API Worker's `env` bindings as cloudflare.config.ts declares them for
 * production, then for previews: the two shapes that get deployed.
 */
export const deployedEnvs = [
  config({ isPreview: false, mode: "production" }).worker.env,
  config({ isPreview: true, mode: "production" }).worker.env,
];
