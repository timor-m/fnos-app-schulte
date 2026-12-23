import assert from "node:assert/strict";
import { hasAndroidFnosTitlebar } from "../packages/ui/src/host-layout";

const android = "Mozilla/5.0 (Linux; Android 15; Redmi; wv) AppleWebKit/537.36";
assert.equal(hasAndroidFnosTitlebar(`${android} FNAppType/Android`), true);
assert.equal(hasAndroidFnosTitlebar(`${android} FNAppVer/1.2.3`), true);
assert.equal(hasAndroidFnosTitlebar(android), false);
assert.equal(hasAndroidFnosTitlebar("Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile Safari/537.36"), false);
assert.equal(hasAndroidFnosTitlebar("Mozilla/5.0 (iPhone) FNAppType/iOS FNAppVer/1.2.3"), false);
assert.equal(hasAndroidFnosTitlebar("Mozilla/5.0 (Windows NT 10.0) FNAppVer/1.2.3"), false);
console.log("Android fnOS host layout tests passed");
