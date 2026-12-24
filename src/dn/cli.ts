#!/usr/bin/env bun
import { dispatch, emit } from "./cli-core.ts";

process.on("uncaughtException", (e) =>
  emit({ ok: false, error: e.message }, 1),
);
dispatch(process.argv.slice(2), process.cwd());
