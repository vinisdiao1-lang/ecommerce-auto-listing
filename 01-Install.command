#!/bin/bash
cd "$(dirname "$0")" || exit 1
exec ./scripts/mac-setup.sh install
