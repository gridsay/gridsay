#!/usr/bin/env -S node --
// `--` stops Node reading options, --env-file among them, from the tool's own arguments.
import { nodeContext } from './context';
import { main } from './main';

process.exitCode = await main(process.argv.slice(2), nodeContext());
