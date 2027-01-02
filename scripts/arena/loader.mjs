// Lets Node run the app's TypeScript engine files directly. It resolves the
// "@/..." alias and extensionless imports, and transpiles TypeScript with the
// project's own typescript package.
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import ts from "typescript"

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const srcRoot = path.join(projectRoot, "src")
const EXTENSIONS = [".ts", ".tsx", ".js", ".mjs", ".json"]

function isFile(file) {
    try {
        return fs.statSync(file).isFile()
    } catch {
        return false
    }
}

function resolveFile(base) {
    if (isFile(base)) return base
    for (const extension of EXTENSIONS) {
        if (isFile(base + extension)) return base + extension
    }
    for (const extension of [".ts", ".tsx", ".js"]) {
        const index = path.join(base, "index" + extension)
        if (isFile(index)) return index
    }
    return null
}

export async function resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
        const file = resolveFile(path.join(srcRoot, specifier.slice(2)))
        if (file) return { url: pathToFileURL(file).href, shortCircuit: true }
    }

    if (context.parentURL?.startsWith("file:") && (specifier.startsWith("./") || specifier.startsWith("../"))) {
        const file = resolveFile(path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier))
        if (file) return { url: pathToFileURL(file).href, shortCircuit: true }
    }

    return nextResolve(specifier, context)
}

export async function load(url, context, nextLoad) {
    if (url.startsWith("file:") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
        const filename = fileURLToPath(url)
        const source = fs.readFileSync(filename, "utf8")
        const compiled = ts.transpileModule(source, {
            fileName: filename,
            compilerOptions: {
                module: ts.ModuleKind.ESNext,
                target: ts.ScriptTarget.ES2022,
                jsx: ts.JsxEmit.ReactJSX,
                esModuleInterop: true,
            },
        })
        return { format: "module", source: compiled.outputText, shortCircuit: true }
    }

    return nextLoad(url, context)
}
