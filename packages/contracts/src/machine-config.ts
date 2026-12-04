import * as Schema from "effect/Schema";

/** The keys `$NF_HOME/config.yaml` admits; a machine setting belongs to this store, not a project. */
export const MACHINE_CONFIG_KEYS = ["sync"] as const;

export const SYNC_CONFIG_KEYS = ["intervalMinutes"] as const;

export const MachineSyncConfig = Schema.Struct({
  /** Minutes between telemetry syncs while `nf serve` runs; `0` turns the schedule off. */
  intervalMinutes: Schema.optionalKey(Schema.Int),
});
export type MachineSyncConfig = typeof MachineSyncConfig.Type;

/** `$NF_HOME/config.yaml`; every key is optional. */
export const MachineConfig = Schema.Struct({
  sync: Schema.optionalKey(MachineSyncConfig),
});
export type MachineConfig = typeof MachineConfig.Type;
