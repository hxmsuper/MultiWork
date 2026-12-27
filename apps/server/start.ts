import { createDemo } from "./app.ts";
console.log(await createDemo().listen({ host: "127.0.0.1", port: 4178 }));
