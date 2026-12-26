import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { demoServerOrigin, demoSettings } from "./demo-env";

const settings = demoSettings();
const { hostname, port } = demoServerOrigin(settings);
const next = fileURLToPath(import.meta.resolve("next/dist/bin/next"));
const server = spawn(process.execPath, [next, "dev", "--hostname", hostname, "--port", String(port)], {
  env: { ...process.env, ...settings }, stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.kill(signal));
}
server.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
server.on("exit", (code) => { process.exitCode = code ?? 1; });
