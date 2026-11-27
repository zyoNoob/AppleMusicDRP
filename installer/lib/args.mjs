// Command-line options for the installer core.

export class UsageError extends Error {}

export const TARGETS = ["vesktop", "stable", "ptb", "canary"];

export const USAGE = `Usage: install.sh / install.ps1 [options]

  --target <t>        vesktop | stable | ptb | canary (repeatable). Default: what's installed.
  --yes               don't ask; use every detected target that can be installed
  --uninstall         undo what earlier runs did and delete the installer's data
  --dry-run           print every step without changing anything
  --build-only        fetch and build Vencord with the plugin, don't touch any client
  --vencord-ref <r>   pin Vencord to a tag or commit (Vencord's own updater can't move a pin)
  --allow-old-plugin  build even if an old copy of the plugin is in your Vencord checkout
  --help              show this help`;

export function parseArgs(argv) {
    const options = {
        targets: [], yes: false, uninstall: false, dryRun: false, buildOnly: false,
        vencordRef: null, allowOldPlugin: false, help: false
    };
    const flags = {
        "--yes": "yes", "--uninstall": "uninstall", "--dry-run": "dryRun", "--build-only": "buildOnly",
        "--allow-old-plugin": "allowOldPlugin", "--help": "help"
    };

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg in flags) {
            options[flags[arg]] = true;
        } else if (arg === "--target") {
            const target = argv[++i];
            if (!TARGETS.includes(target)) throw new UsageError(`--target needs one of: ${TARGETS.join(", ")}`);
            if (!options.targets.includes(target)) options.targets.push(target);
        } else if (arg === "--vencord-ref") {
            const ref = argv[++i];
            if (!ref || ref.startsWith("--")) throw new UsageError("--vencord-ref needs a tag or commit");
            options.vencordRef = ref;
        } else {
            throw new UsageError(`unknown option: ${arg}`);
        }
    }
    return options;
}
