#!/bin/bash
exec flatpak run --filesystem=/tmp --filesystem="$HOME/projekty/graft" io.github.ungoogled_software.ungoogled_chromium "$@"
