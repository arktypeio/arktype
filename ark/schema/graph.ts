// imported first so shared modules load in index order
// eslint-disable-next-line @typescript-eslint/no-restricted-imports
import "./index.ts"
import { encode, projectNode } from "./shared/graph.ts"
import { $ark } from "./shared/registry.ts"

export * from "./shared/graph.ts"

// installs projection and encoding, which .project and .encode require
$ark.project = projectNode
$ark.encode = encode
