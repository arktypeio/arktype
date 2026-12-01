import { attest, contextualize } from "@ark/attest"
import { precompile, type PrecompilePluginOptions } from "@ark/aot/unplugin"
import { build } from "esbuild"
import { spawnSync } from "node:child_process"
import { join } from "node:path"
import { tempPath, writeFixture } from "./utils.ts"

const conditions = ["ark-ts", "production"]

// what a program logs, its main.ts bundled for production with no member set,
// run from file (a module of its own may import the bundle at ./out/main.js)
const logged = async (
	name: string,
	files: Record<string, string>,
	file = "out/main.js",
	opts?: PrecompilePluginOptions
): Promise<string> => {
	const dir = writeFixture(
		{ "package.json": '{ "type": "module" }', ...files },
		tempPath("libraries", name)
	)
	await build({
		entryPoints: [join(dir, "main.ts")],
		outfile: join(dir, "out", "main.js"),
		bundle: true,
		platform: "node",
		format: "esm",
		// a CommonJS dependency's require
		banner: {
			js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);'
		},
		conditions,
		logLevel: "silent",
		plugins: [precompile.esbuild({ conditions, cwd: dir, ...opts })]
	})
	const { stdout, stderr } = spawnSync(process.execPath, [join(dir, file)], {
		encoding: "utf8"
	})
	return stdout || stderr
}

// the same, whether the build reads the bundle whole or a module at a time
const loggedEither = async (
	name: string,
	files: Record<string, string>
): Promise<string> => {
	const whole = await logged(name, files)
	attest(
		await logged(`${name}-unscanned`, files, undefined, { prune: false })
	).equals(whole)
	return whole
}

contextualize(function (this: Mocha.Suite) {
	this.timeout(120_000)

	it("MCP's tools/list has a tool's input JSON Schema", async () => {
		const out = await loggedEither("mcp", {
			"main.ts": `import { Client } from "@modelcontextprotocol/client"
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server"
import { type } from "arktype"

const server = new McpServer({ name: "greeter", version: "1.0.0" })
server.registerTool(
	"greet",
	{ inputSchema: type({ name: "string" }) },
	({ name }) => ({ content: [{ type: "text", text: \`Hello, \${name}!\` }] })
)
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
const client = new Client({ name: "test", version: "1.0.0" })
await server.connect(serverTransport)
await client.connect(clientTransport)
const { tools } = await client.listTools()
console.log(JSON.stringify(tools[0].inputSchema))
await client.close()
`
		})
		attest(out)
			.snap(`{"type":"object","properties":{"name":{"type":"string"}},"required":["name"],"$schema":"https://json-schema.org/draft/2020-12/schema"}
`)
	})

	it("Elysia's OpenAPI document has a route's body JSON Schema", async () => {
		const out = await loggedEither("elysia", {
			"main.ts": `import { openapi } from "@elysiajs/openapi"
import { type } from "arktype"
import { Elysia } from "elysia"

const app = new Elysia()
	.use(openapi())
	.post("/users", ({ body }) => body, { body: type({ name: "string" }) })
const res = await app.handle(new Request("http://localhost/openapi/json"))
const spec: any = await res.json()
console.log(JSON.stringify(spec.paths["/users"].post.requestBody.content["application/json"].schema))
`
		})
		attest(out)
			.snap(`{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"name":{"type":"string"}},"required":["name"]}
`)
	})

	it("the AI SDK passes a tool's input JSON Schema to the model", async () => {
		const out = await loggedEither("ai", {
			"main.ts": `import { generateText, tool } from "ai"
import { MockLanguageModelV4 } from "ai/test"
import { type } from "arktype"

const weather = tool({
	inputSchema: type({ city: "string" }),
	execute: async ({ city }) => city
})
const model = new MockLanguageModelV4({
	doGenerate: async (options: any) => {
		console.log(JSON.stringify(options.tools[0].inputSchema))
		return {
			content: [],
			finishReason: { unified: "stop", raw: "stop" },
			usage: {
				inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
				outputTokens: { total: 0, text: 0, reasoning: 0 }
			},
			warnings: []
		} as any
	}
})
await generateText({ model, tools: { weather }, prompt: "weather?" })
`
		})
		attest(out)
			.snap(`{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","properties":{"city":{"type":"string"}},"required":["city"],"additionalProperties":false}
`)
	})

	it("oRPC's OpenAPI document has a procedure's input JSON Schema, with a Date", async () => {
		const out = await loggedEither("orpc", {
			"main.ts": `import { experimental_ArkTypeToJsonSchemaConverter } from "@orpc/arktype"
import { OpenAPIGenerator } from "@orpc/openapi"
import { os } from "@orpc/server"
import { type } from "arktype"

const createUser = os
	.route({ method: "POST", path: "/users" })
	.input(type({ name: "string", at: "Date" }))
	.handler(({ input }) => input)
const generator = new OpenAPIGenerator({
	schemaConverters: [new experimental_ArkTypeToJsonSchemaConverter()]
})
const spec: any = await generator.generate({ createUser })
console.log(JSON.stringify(spec.paths["/users"].post.requestBody.content["application/json"].schema))
`
		})
		// @orpc/arktype's fallback writes the Date
		attest(out)
			.snap(`{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"at":{"type":"string","format":"date-time"},"name":{"type":"string"}},"required":["at","name"]}
`)
	})

	it("a dependency's toJsonSchema() passing a target reads that target's schema", async () => {
		const out = await loggedEither("target", {
			"node_modules/convert/package.json":
				'{ "name": "convert", "type": "module", "exports": "./index.js" }',
			"node_modules/convert/index.js":
				'export const convert = schema => schema.toJsonSchema({ target: "draft-07" })\n',
			"node_modules/convert/index.d.ts":
				"export declare const convert: (schema: object) => unknown\n",
			"main.ts": `import { type } from "arktype"
import { convert } from "convert"

console.log(JSON.stringify(convert(type({ name: "string" }))))
`
		})
		attest(out)
			.snap(`{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","properties":{"name":{"type":"string"}},"required":["name"]}
`)
	})

	it("a module bakes what it reads of a validator it imports, in a build reading one module at a time", async () => {
		const out = await logged(
			"importers",
			{
				"schemas.ts": `import { type } from "arktype"

export const User = type({ name: "string" })

// what it holds only this module has, so it's baked here
export const Even = type("number").narrow(function even(n) {
	return n % 2 === 0
})
`,
				"schema.ts": `import { User } from "./schemas.ts"

export const schema = User.toJsonSchema()
`,
				"described.ts": `import { read } from "reader"
import { Even, User } from "./schemas.ts"

export const described = read(User, "description")
export const even = read(Even, "expression")
`,
				"node_modules/reader/package.json":
					'{ "name": "reader", "type": "module", "exports": "./index.js" }',
				"node_modules/reader/index.js":
					"export const read = (schema, key) => schema[key]\n",
				"node_modules/reader/index.d.ts":
					"export declare const read: (schema: object, key: string) => unknown\n",
				"main.ts": `import { described, even } from "./described.ts"
import { schema } from "./schema.ts"

console.log(JSON.stringify(schema))
console.log(described)
console.log(even)
`
			},
			"out/main.js",
			{ prune: false }
		)
		attest(out)
			.snap(`{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"name":{"type":"string"}},"required":["name"]}
{ name: a string }
number & even
`)
	})

	it("a module bakes what it reads through a namespace a module exports, in a build reading one module at a time", async () => {
		const out = await logged(
			"nestedNamespaces",
			{
				"schemas.ts": `import { type } from "arktype"

export const User = type({ name: "string" })
`,
				"index.ts": `export * as inner from "./schemas.ts"
`,
				"main.ts": `import * as ns from "./index.ts"

const describe = schema => schema.description
console.log(describe(ns.inner.User))
`
			},
			"out/main.js",
			{ prune: false }
		)
		attest(out).snap(`{ name: a string }
`)
	})

	it("a module's bake keeps the targets another module's bake answers, in a build reading one module at a time", async () => {
		const out = await logged(
			"bakeOrder",
			{
				"schemas.ts": `import { type } from "arktype"

export const Name = type("string").describe("a name")
`,
				"held.ts": `import { Name } from "./schemas.ts"

export const held = new (class {
	schema = Name
})()
`,
				"main.ts": `import { held } from "./held.ts"
import { Name } from "./schemas.ts"

// read as it runs, so the build doesn't fold it
const name = Date.now() > 0 && Name
console.log(JSON.stringify(name.toJsonSchema()))
console.log(JSON.stringify(held.schema.toJsonSchema({ target: "draft-07" })))
`
			},
			"out/main.js",
			{ prune: false }
		)
		attest(out)
			.snap(`{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"string","description":"a name"}
{"$schema":"http://json-schema.org/draft-07/schema#","type":"string","description":"a name"}
`)
	})

	it("a module loading another whole bakes each member into each validator it exports", async () => {
		const out = await logged(
			"wholes",
			{
				"schemas.ts": `import { type } from "arktype"

export const User = type({ name: "string" })
`,
				"lazy.ts": `import { type } from "arktype"

export const Item = type({ id: "number" })
`,
				"node_modules/reader/package.json":
					'{ "name": "reader", "type": "module", "exports": "./index.js" }',
				"node_modules/reader/index.js":
					"export const read = (schemas, name, key) => schemas[name][key]\n",
				"node_modules/reader/index.d.ts":
					"export declare const read: (schemas: object, name: string, key: string) => unknown\n",
				"main.ts": `import { read } from "reader"
import * as schemas from "./schemas.ts"

console.log(read(schemas, "User", "description"))
console.log(read(await import("./lazy.ts"), "Item", "expression"))
`
			},
			"out/main.js",
			{ prune: false }
		)
		attest(out).snap(`{ name: a string }
{ id: number }
`)
	})

	it("a module loading another only by import() bakes each member into each validator it exports", async () => {
		const out = await logged(
			"dynamicImports",
			{
				"schemas.ts": `import { type } from "arktype"

export const User = type({ name: "string" })
`,
				"main.ts": `const { User } = await import("./schemas.ts")

console.log(User.description)
`
			},
			"out/main.js",
			{ prune: false }
		)
		attest(out).snap(`{ name: a string }
`)
	})

	it("a module loading another whole bakes each member into each namespace it exports", async () => {
		const out = await logged(
			"wholeNamespaces",
			{
				"schemas.ts": `import { type } from "arktype"

export const User = type({ name: "string" })
`,
				"index.ts": `export * as inner from "./schemas.ts"
`,
				"node_modules/reader/package.json":
					'{ "name": "reader", "type": "module", "exports": "./index.js" }',
				"node_modules/reader/index.js":
					"export const read = (schemas, path, key) => path.reduce((o, k) => o[k], schemas)[key]\n",
				"node_modules/reader/index.d.ts":
					"export declare const read: (schemas: object, path: string[], key: string) => unknown\n",
				"main.ts": `import { read } from "reader"
import * as all from "./index.ts"

console.log(read(all, ["inner", "User"], "description"))
`
			},
			"out/main.js",
			{ prune: false }
		)
		attest(out).snap(`{ name: a string }
`)
	})

	it("an entry's export bakes nothing, so a read outside the bundle is undefined", async () => {
		const out = await logged(
			"entry",
			{
				"main.ts": `import { type } from "arktype"

export const User = type({ name: "string" })
`,
				"reader.js": `import { User } from "./out/main.js"

console.log(User({ name: "Ada" }).name)
console.log(User.expression, User.toJsonSchema, User["~standard"].jsonSchema, String(User))
`
			},
			"reader.js"
		)
		attest(out).snap(`Ada
undefined undefined undefined Type
`)
	})

	it("members' toJsonSchema bakes each target, so a read outside the bundle passing one gets it", async () => {
		const out = await logged(
			"entryTargets",
			{
				"main.ts": `import { type } from "arktype"

export const User = type({ name: "string | null" })
export const Event = type({ at: "Date" })
`,
				"reader.js": `import { Event, User } from "./out/main.js"

for (const target of ["draft-2020-12", "draft-07", "openapi-3.0"])
	console.log(JSON.stringify(User.toJsonSchema({ target })))
const date = ctx => ({ ...ctx.base, format: "date-time" })
console.log(JSON.stringify(Event.toJsonSchema({ target: "draft-07", fallback: { date } })))
`
			},
			"reader.js",
			{ members: { toJsonSchema: true } }
		)
		attest(out)
			.snap(`{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"name":{"anyOf":[{"type":"string"},{"type":"null"}]}},"required":["name"]}
{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","properties":{"name":{"anyOf":[{"type":"string"},{"type":"null"}]}},"required":["name"]}
{"type":"object","properties":{"name":{"type":"string","nullable":true}},"required":["name"]}
{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","properties":{"at":{"format":"date-time"}},"required":["at"]}
`)
	})

	it("a validator's JSON Schema throws the ToJsonSchema.Error a dependency reading @ark/schema checks for, as arktype's does", async () => {
		const out = await loggedEither("jsonSchemaError", {
			"node_modules/convert/package.json":
				'{ "name": "convert", "type": "module", "exports": "./index.js" }',
			"node_modules/convert/index.js": `import { ToJsonSchema } from "@ark/schema"

export const caught = write => {
	try {
		return write()
	} catch (e) {
		return [e instanceof ToJsonSchema.Error, e.code]
	}
}
`,
			"node_modules/convert/index.d.ts":
				"export declare const caught: (write: () => unknown) => unknown\n",
			"main.ts": `import { type } from "arktype"
import { caught } from "convert"

const Event = type({ at: "Date", n: type("number").narrow(n => n > 0) })

// thrown as baked, with no fallback and with one writing the narrow but not the Date
console.log(
	JSON.stringify([
		caught(() => Event.toJsonSchema()),
		caught(() => Event.toJsonSchema({ fallback: { predicate: ctx => ctx.base } }))
	])
)
`
		})
		attest(out).snap(`[[true,"date"],[true,"date"]]
`)
	})

	it("precompiles code checking instanceof ToJsonSchemaError imported from arktype", async () => {
		const out = await loggedEither("jsonSchemaErrorFromArktype", {
			"main.ts": `import { ToJsonSchemaError, type } from "arktype"

const Event = type({ at: "Date" })
try {
	Event.toJsonSchema()
} catch (e) {
	console.log(JSON.stringify([e instanceof ToJsonSchemaError, e instanceof ToJsonSchemaError && e.code]))
}
`
		})
		attest(out).snap(`[true,"date"]
`)
	})
})
