import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import ts from "typescript";
import { accessorInlineTransformersFromEnv, getAccessorInlineOptionsFromEnv } from "./accessorInlineTransformer.mjs";

const tsconfigArg = process.argv[2] || "tsconfig.build.json";
const configPath = resolve(tsconfigArg);
const options = getAccessorInlineOptionsFromEnv();

if (!options) {
    execFileSync("tsc", ["-b", tsconfigArg], { stdio: "inherit" });
    process.exit(0);
}

const config = ts.readConfigFile(configPath, ts.sys.readFile);
if (config.error) {
    throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
}

const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(configPath), {
    incremental: false,
    composite: false,
    tsBuildInfoFile: undefined,
    noEmit: false,
    emitDeclarationOnly: false,
});

const program = ts.createProgram(parsed.fileNames, parsed.options);
const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)];
if (diagnostics.some((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)) {
    const formatted = ts.formatDiagnosticsWithColorAndContext(diagnostics, {
        getCanonicalFileName: (file) => file,
        getCurrentDirectory: () => process.cwd(),
        getNewLine: () => "\n",
    });
    process.stderr.write(formatted + "\n");
    process.exit(1);
}

const emitResult = program.emit(undefined, undefined, undefined, undefined, accessorInlineTransformersFromEnv(program));
const emitDiagnostics = emitResult.diagnostics;
if (emitDiagnostics.some((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)) {
    const formatted = ts.formatDiagnosticsWithColorAndContext(emitDiagnostics, {
        getCanonicalFileName: (file) => file,
        getCurrentDirectory: () => process.cwd(),
        getNewLine: () => "\n",
    });
    process.stderr.write(formatted + "\n");
    process.exit(1);
}
if (emitResult.emitSkipped) {
    process.stderr.write("TypeScript emit was skipped.\n");
    process.exit(1);
}
