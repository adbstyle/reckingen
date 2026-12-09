// Startet die Edge Function lokal auf PORT (für integration_test.ts).
const port = Number(Deno.env.get("PORT") || 8731);
const echt = Deno.serve;
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (h: any) => echt({ port, hostname: "127.0.0.1", onListen() {} }, h);
await import("../functions/anmeldung/index.ts");
