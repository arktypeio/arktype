import { getShellOutput, shell } from "@ark/fs"
import { throwError } from "@ark/util"
import { spawn, spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { preview } from "../docs/lib/bench/preview.ts"
import {
	isVersionOnNpm,
	npmVersionStatusOf,
	packagesByScope,
	publishOrder
} from "./shared.ts"

// publishes each version npm doesn't have yet, then tags and releases each one
// npm has, so a rerun after a failure finishes what the failed run started.
// --dry-run packs each publish and prints the rest without changing anything.
const dryRun = process.argv.includes("--dry-run")

const isPrerelease = (version: string) => version.includes("-")

// a prerelease goes to next, so installs keep resolving the latest stable
const distTagOf = (version: string) =>
	isPrerelease(version) ? "next" : "latest"

// each package publishes under exactly one name, since every alias is another
// identity CI can publish and a way to install two copies of one runtime
const releases = await Promise.all(
	publishOrder.map(async pkg => ({
		pkg,
		tag: `${pkg.name}@${pkg.version}`,
		isOnNpm: await isVersionOnNpm(pkg.name, pkg.version)
	}))
)

type Release = (typeof releases)[number]

// npm reserves a version immediately on PUT 202 while its per-version GET can
// still return 404 until async processing finishes (~1-20 min), so treat a
// duplicate-version rejection as already published
const alreadyPublishedMatcher =
	/cannot publish over the previously published versions|epublishconflict/i

type PublishExit = {
	code: number | null
	signal: NodeJS.Signals | null
}

// what origin has, since a tag a failed local run created was never pushed
const existingTags = new Set(
	getShellOutput("git ls-remote --tags origin")
		.split("\n")
		.map(line => line.split("refs/tags/")[1]?.replace("^{}", ""))
)

const existingReleases = new Set(
	getShellOutput(
		`gh release list --limit 10000 --json tagName --jq ".[].tagName"`
	).split("\n")
)

const publish = async (release: Release) => {
	const args = [
		"publish",
		"--no-git-checks",
		"--tag",
		distTagOf(release.pkg.version),
		...(dryRun ? ["--dry-run"] : [])
	]
	const child = spawn("pnpm", args, {
		cwd: release.pkg.path,
		stdio: ["inherit", "pipe", "pipe"],
		shell: process.platform === "win32"
	})
	let output = ""
	child.stdout.setEncoding("utf8")
	child.stderr.setEncoding("utf8")
	child.stdout.on("data", (chunk: string) => {
		process.stdout.write(chunk)
		output += chunk
	})
	child.stderr.on("data", (chunk: string) => {
		process.stderr.write(chunk)
		output += chunk
	})
	const { code, signal } = await new Promise<PublishExit>((resolve, reject) => {
		child.on("error", reject)
		child.on("close", (exitCode, exitSignal) =>
			resolve({ code: exitCode, signal: exitSignal })
		)
	})
	if (code !== 0) {
		if (!dryRun && alreadyPublishedMatcher.test(output)) {
			if (await isVersionOnNpm(release.pkg.name, release.pkg.version)) {
				console.log(`${release.tag} is already published on npm; continuing.`)
				release.isOnNpm = true
				return
			}
			// the packument's `time` keeps a version npm unpublished, which it
			// never lets be published again, so only that case can't finish
			const status = await npmVersionStatusOf(
				release.pkg.name,
				release.pkg.version
			)
			if (status === "unpublished") {
				throwError(
					`${release.tag} was published and then unpublished, and npm never accepts that version again. Bump it and rerun.`
				)
			}
			if (status === "absent") {
				console.warn(
					`${release.tag} was rejected as already published, but npm doesn't list it yet, as for a publish it is still processing; continuing.`
				)
			} else
				console.log(`${release.tag} is already published on npm; continuing.`)
			release.isOnNpm = true
			return
		}
		throwError(
			`pnpm ${args.join(" ")} failed for ${release.tag} (exit ${code ?? signal})`
		)
	}
	if (!dryRun) release.isOnNpm = true
}

const toPublish = releases.filter(release => !release.isOnNpm)

// a stable arktype deploys the site, whose homepage calls precompile
// unreleased and its numbers a draft while preview is set
const stableType = toPublish.find(
	({ pkg }) => pkg.scope === "type" && !isPrerelease(pkg.version)
)
if (preview && stableType) {
	throwError(
		`${stableType.tag} can't be published while preview is set in ark/docs/lib/bench/preview.ts. Rerun the homepage bench on the release commit and remove preview, or publish a prerelease.`
	)
}

for (const release of toPublish) await publish(release)

// in a dry run, what the publishes above would have put on npm
const onNpm = dryRun ? releases : releases.filter(release => release.isOnNpm)

// a tag or GitHub release that's missing for a version on npm is one a failed
// run didn't get to, so it's created now, at the commit being published
const toTag = onNpm.filter(({ tag }) => !existingTags.has(tag))
const toRelease = onNpm.filter(({ tag }) => !existingReleases.has(tag))

// GitHub Releases rejects bodies over 125,000 characters (HTTP 422), and major
// releases like 3.0.0 have changelogs well past that limit, so cap inline notes
// and link the full CHANGELOG.md
const maxReleaseNotesLength = 30_000

const releaseNotesOf = ({ pkg, tag }: Release): string => {
	const changelogPath = join(pkg.path, "CHANGELOG.md")
	if (!existsSync(changelogPath)) return `Release ${tag}.`
	const changelog = readFileSync(changelogPath, "utf8")
	const escaped = pkg.version.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&")
	const match = new RegExp(`(?:^|\\n)## ${escaped}\\r?\\n`).exec(changelog)
	if (!match) return `Release ${tag}.`
	const bodyStart = match.index + match[0].length
	const nextHeading = changelog.indexOf("\n## ", bodyStart)
	const section = (
		nextHeading === -1 ?
			changelog.slice(bodyStart)
		:	changelog.slice(bodyStart, nextHeading)).trim()
	const fullUrl = `https://github.com/arktypeio/arktype/blob/${tag}/ark/${pkg.scope}/CHANGELOG.md`
	const footer = `\n\nFull changelog: ${fullUrl}`
	if (!section) return `Release ${tag}.${footer}`
	const body =
		section.length > maxReleaseNotesLength ?
			`${section.slice(0, maxReleaseNotesLength).trimEnd()}\n\n...`
		:	section
	return `${body}${footer}`
}

// GitHub's latest release is arktype's; create stable arktype releases as
// drafts so watcher emails don't fire before deploy makes docs live and major
// launches can publish curated notes once checks pass
const releaseVisibilityOf = ({ pkg }: Release) =>
	isPrerelease(pkg.version) ? "--prerelease"
	: pkg.scope === "type" ? "--draft"
	: "--latest=false"

const releaseArgsOf = (release: Release) => [
	"release",
	"create",
	release.tag,
	"--title",
	release.tag,
	"--notes",
	releaseNotesOf(release),
	releaseVisibilityOf(release)
]

// a prerelease's docs deploy under its major, e.g. arktype.io/3, beside the
// stable docs, which publish.yml rebuilds from the latest stable tag
const deploysSite = !isPrerelease(packagesByScope.type.version)

if (dryRun) {
	const list = (heading: string, items: string[]) =>
		console.log(
			`\n${heading}:${items.length ? items.map(item => `\n  ${item}`).join("") : " none"}`
		)
	list(
		"publish",
		toPublish.map(
			({ tag, pkg }) => `${tag} under the ${distTagOf(pkg.version)} dist-tag`
		)
	)
	list(
		"skip, already on npm",
		releases.filter(release => release.isOnNpm).map(({ tag }) => tag)
	)
	list(
		"tag and push",
		toTag.map(({ tag }) => tag)
	)
	list(
		"create GitHub release",
		toRelease.map(release => `${release.tag} ${releaseVisibilityOf(release)}`)
	)
	// publish.yml's version job decides the same way
	console.log(
		`\nsite: ${deploysSite ? "deploys" : `deploys the latest stable docs, with ${packagesByScope.type.name}@${packagesByScope.type.version}'s at /${packagesByScope.type.version.split(".")[0]}`}`
	)
} else {
	for (const { tag } of toTag) shell(`git tag --force ${tag}`)
	if (toTag.length) {
		shell(
			`git push origin ${toTag.map(({ tag }) => `refs/tags/${tag}`).join(" ")}`
		)
	}
	for (const release of toRelease) {
		const { status, error } = spawnSync("gh", releaseArgsOf(release), {
			stdio: "inherit"
		})
		if (error) throw error
		if (status !== 0)
			throwError(`gh release create failed for ${release.tag} (exit ${status})`)
	}
}
