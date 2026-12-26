import { keywordRowsByTable, type KeywordTableName } from "../lib/keywords.ts"
import { Table } from "./mdx/Table.tsx"

const withInlineCode = (text: string) =>
	text
		.split(/`([^`]+)`/)
		.map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))

type KeywordNameProps = { alias: string }

/** `string.email` as ArkDark shows it: the subtype path in teal */
const KeywordName = ({ alias }: KeywordNameProps) => {
	const dot = alias.indexOf(".")
	return (
		<button
			type="button"
			className="kw-copy"
			data-kw={alias}
			aria-label={`Copy keyword ${alias}`}
			title={`Copy "${alias}"`}
		>
			<code className="kw-name">
				{dot === -1 ?
					alias
				:	<>
						{alias.slice(0, dot)}
						<span className="kw-path">{alias.slice(dot)}</span>
					</>
				}
			</code>
		</button>
	)
}

type KeywordTableProps = { name: KeywordTableName }

/**
 * A group's keywords. Each row's id is its alias, so `#string.email` links
 * to it, except a group's own root, whose id belongs to the group's heading.
 */
export const KeywordTable = ({ name }: KeywordTableProps) => (
	<Table className="keyword-table" data-kw-group={name}>
		<thead>
			<tr>
				<th scope="col">keyword</th>
				<th scope="col">description</th>
			</tr>
		</thead>
		<tbody>
			{keywordRowsByTable[name].map(({ alias, description }) => (
				<tr key={alias} id={alias === name ? undefined : alias}>
					<td>
						<KeywordName alias={alias} />
					</td>
					<td>{withInlineCode(description)}</td>
				</tr>
			))}
		</tbody>
	</Table>
)
