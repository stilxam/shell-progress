# shell-progress

Live, tqdm-style progress bars above the Claude Code prompt for background
shells.

```
● Train model        █████████████▌░░░░░░░░░░░░░░░░  45%  450/1000  00:12<00:15, 36.1it/s
● Start dev server   running 01:04
✓ Download data      ██████████████████████████████ 100%  00:31
```

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install shell-progress --marketplace stilxam/shell-progress
```

Answer `y` to add the marketplace, then pick a scope.

## How it works

Once a second it reads the last 8 KB of each background shell's output file and
looks for a tqdm bar, a percentage, or a count such as `[12/48]` or
`Epoch 3/10`. A shell that prints no progress gets a row with its elapsed time.
Finished rows stay for about eight seconds, green when the shell completed and
red when it failed or was killed. It makes no model calls and no network
requests.

## Limits

- A program has to print its progress. Some hide their bars outside a terminal,
  and Python's `print` may need `python -u`.
- Nested tqdm bars can flicker, as only the newest line is shown.
- Any percentage in the output can be taken for progress.
- Seeing that a shell has ended without a notification needs Linux's `/proc`.
- The path of the output file is an internal field of Claude Code, so an update
  may break this. Written against version 2.1.347.

## License

[MITNC-1.1](LICENSE) (MIT + No Capture). Source-available, not OSI open source.
