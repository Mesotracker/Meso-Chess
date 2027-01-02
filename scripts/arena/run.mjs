import { register } from "node:module"

register("./loader.mjs", import.meta.url)

const { runArenaCli } = await import("./generator.ts")
await runArenaCli(process.argv.slice(2))
