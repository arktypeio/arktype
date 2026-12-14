import { attest, contextualize } from "@ark/attest"
import { arktypeVersion } from "@ark/aot/internal/version.ts"
import { fromHere, readFile, readJson } from "@ark/fs"
import { arkUtilVersion } from "@ark/util"
import * as runtime from "arktype/runtime"

type PackageVersionManifest = {
	version: string
	arkAotVersion?: string
}

const manifestOf = (pkg: string) =>
	readJson(fromHere("..", "..", pkg, "package.json")) as PackageVersionManifest

contextualize(() => {
	it("keeps arktype, @ark/aot, and @ark/util versions in lockstep", () => {
		const typePkg = manifestOf("type")
		const aotPkg = manifestOf("aot")
		const utilPkg = manifestOf("util")
		const expected = typePkg.version
		const utilDts = readFile(
			fromHere("..", "..", "docs", "components", "dts", "util.ts")
		)

		attest(aotPkg.version).equals(expected)
		attest(typePkg.arkAotVersion).equals(expected)
		attest(arktypeVersion).equals(expected)
		attest(utilPkg.version).equals(expected)
		attest(arkUtilVersion).equals(expected)
		attest(utilDts.includes(`arkUtilVersion = \\"${expected}\\"`)).equals(true)

		const runtimeMarker = `precompiledForArktype_${expected.replace(/\W/g, "_")}`
		attest((runtime as Record<string, unknown>)[runtimeMarker]).equals(true)
	})
})
