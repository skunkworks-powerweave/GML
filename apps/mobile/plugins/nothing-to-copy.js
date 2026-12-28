// Android 12 and later copies an app's data to a new phone although `allowBackup` is off. The new phone would get the
// encrypted databases without their key, which never leaves the old one, and could not open them. So nothing is copied.
const { AndroidConfig, XML, withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

const DOMAINS = ["root", "file", "database", "sharedpref", "external", "device_root", "device_file", "device_database", "device_sharedpref"];
const nothing = [{ exclude: DOMAINS.map((domain) => ({ $: { domain, path: "." } })) }];

module.exports = (config) =>
  withDangerousMod(
    withAndroidManifest(config, (c) => {
      AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults).$["android:dataExtractionRules"] = "@xml/nothing_to_copy";
      return c;
    }),
    [
      "android",
      async (c) => {
        await XML.writeXMLAsync({
          path: `${c.modRequest.platformProjectRoot}/app/src/main/res/xml/nothing_to_copy.xml`,
          xml: { "data-extraction-rules": { "cloud-backup": nothing, "device-transfer": nothing } },
        });
        return c;
      },
    ],
  );
