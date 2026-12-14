<div align="center">
  <img src="https://arktype.io/image/logo.png" height="64px" />
  <h1>ArkType</h1>
</div>
<div align="center">

[ArkType](https://arktype.io) syntax highlighting and inline errors ⛵

[Install the extension](https://marketplace.visualstudio.com/items?itemName=arktypeio.arkdark)

</div>

[ArkType](https://arktype.io) is TypeScript's smallest, fastest validator. [Get started](https://arktype.io/docs/intro/setup), or see the project [on GitHub](https://github.com/arktypeio/arktype).

## Features

- syntax highlighting for strings that are part of an ArkType definition

![syntax highlighting](https://raw.githubusercontent.com/arktypeio/arktype/refs/heads/main/ark/extension/highlighting.png)

- inline type error summaries optimized for ArkType via [ErrorLens](https://github.com/usernamehw/vscode-error-lens)

![errorLens](https://raw.githubusercontent.com/arktypeio/arktype/refs/heads/main/ark/extension/errorLens.png)

See [arktype.io/docs/editor](https://arktype.io/docs/editor) for the settings it changes and the JetBrains, Zed, Neovim and Helix integrations.

## Contributing

**Run > Debugger** (`F5` by default) will launch the extension in another window, allowing you to see the effects of your changes on whatever code you open in it.

#### Update syntax highlighting rules

See [injected.tmLanguage.json](https://github.com/arktypeio/arktype/blob/main/ark/extension/injected.tmLanguage.json)

To determine which scopes need to be changed, you can view scopes applied to any file in VSCode by opening the Command Palette (Ctrl+Shift+P by default) and searching "Developer: Inspect Editor Tokens and Scopes".

Changes to `injected.tmLanguage.json` should be mirrored to [tsWithArkType.tmLanguage.json](https://github.com/arktypeio/arktype/blob/main/ark/extension/tsWithArkType.tmLanguage.json).

The JetBrains plugin ([ark/jetbrains](https://github.com/arktypeio/arktype/tree/main/ark/jetbrains)) runs `injected.tmLanguage.json` and the `errorLens.replace` rules in `package.json` as they are here, so a change to either reaches both editors.

#### Testing tsWithArkType.tmLanguage.json

To test the standalone rules for TS w/ ArkType highlighting, replace `grammars` in `package.json` with the following:

```json
"grammars": {
	"scopeName": "source.ts",
	"language": "typescript",
	"path": "tsWithArkType.tmLanguage.json"
}
```

Be sure to switch back before publishing!

> [!IMPORTANT]  
> You must reload the extension host window to see scope changes reflected
