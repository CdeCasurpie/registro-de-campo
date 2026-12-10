const fs = require("node:fs/promises");
const path = require("node:path");
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

module.exports = function noReportBackup(config) {
  config = withAndroidManifest(config, (result) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(result.modResults);
    app.$["android:allowBackup"] = "false";
    app.$["android:fullBackupContent"] = "false";
    app.$["android:dataExtractionRules"] = "@xml/no_report_backup";
    return result;
  });
  return withDangerousMod(config, ["android", async (result) => {
    const dir = path.join(result.modRequest.platformProjectRoot, "app/src/main/res/xml");
    const excluded = ["root", "file", "database", "sharedpref", "external"]
      .map((domain) => `<exclude domain="${domain}" path="."/>`).join("\n");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "no_report_backup.xml"),
      `<data-extraction-rules>
  <cloud-backup>${excluded}</cloud-backup>
  <device-transfer>${excluded}</device-transfer>
</data-extraction-rules>\n`);
    return result;
  }]);
};
