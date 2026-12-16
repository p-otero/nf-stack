import * as Schema from "effect/Schema";

/** The keys `$NF_HOME/config.yaml` admits; a machine setting belongs to this store, not a project. */
export const MACHINE_CONFIG_KEYS = ["sync", "serve"] as const;

export const SYNC_CONFIG_KEYS = ["intervalMinutes"] as const;

export const SERVE_CONFIG_KEYS = ["autoStart"] as const;

export const MachineSyncConfig = Schema.Struct({
  /** Minutes between telemetry syncs while `nf serve` runs; `0` turns the schedule off. */
  intervalMinutes: Schema.optionalKey(Schema.Int),
});
export type MachineSyncConfig = typeof MachineSyncConfig.Type;

export const MachineServeConfig = Schema.Struct({
  /** Whether a coordinator's write starts the board in the background when it is not running. */
  autoStart: Schema.optionalKey(Schema.Boolean),
});
export type MachineServeConfig = typeof MachineServeConfig.Type;

/** `$NF_HOME/config.yaml`; every key is optional. */
export const MachineConfig = Schema.Struct({
  sync: Schema.optionalKey(MachineSyncConfig),
  serve: Schema.optionalKey(MachineServeConfig),
});
export type MachineConfig = typeof MachineConfig.Type;
