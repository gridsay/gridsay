#!/usr/bin/env node
import { nodeContext } from './context';
import { main } from './main';

process.exitCode = await main(process.argv.slice(2), nodeContext());
