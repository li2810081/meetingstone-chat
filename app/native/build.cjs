"use strict";

const { execFileSync } = require("node:child_process");
const { mkdirSync } = require("node:fs");
const path = require("node:path");

const compiler = path.join(process.env.SystemRoot || "C:\\Windows",
  "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
const build = path.resolve(__dirname, "..", "build");
mkdirSync(build, { recursive: true });
execFileSync(compiler, [
  "/nologo", "/noconfig", "/target:exe", "/platform:x64", "/optimize+", "/debug-",
  "/reference:System.dll", "/out:" + path.join(build, "WheelRelease.exe"),
  path.join(__dirname, "WheelRelease.cs"),
], { windowsHide: true, stdio: "inherit", cwd: __dirname });
