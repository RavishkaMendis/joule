// Android cloud backup: keep the database (the last safety net when a phone is
// lost), leave progress photos out of Google's cloud. Cache folders, where the
// capture photos live, are never backed up by Android, so need no rule.
//
// A phone-to-phone transfer is not a cloud backup and still carries everything.
// PHOTO_FOLDER mirrors PHOTO_DIR_NAME in src/lib/coach/photoFs.ts, which lives
// under the app's files directory (Android domain "file").

const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

const PHOTO_FOLDER = 'progress-photos';
const EXCLUDE = `<exclude domain="file" path="${PHOTO_FOLDER}/" />`;

const FILES = {
  // Android 12 and later.
  'joule_data_extraction_rules.xml': `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
    ${EXCLUDE}
  </cloud-backup>
</data-extraction-rules>
`,
  // Android 11 and earlier.
  'joule_backup_rules.xml': `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
  ${EXCLUDE}
</full-backup-content>
`,
};

function withBackupRules(config) {
  const withManifest = withAndroidManifest(config, (mod) => {
    const application = mod.modResults.manifest.application[0];
    application.$['android:dataExtractionRules'] = '@xml/joule_data_extraction_rules';
    application.$['android:fullBackupContent'] = '@xml/joule_backup_rules';
    return mod;
  });
  return withDangerousMod(withManifest, [
    'android',
    async (mod) => {
      const dir = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/res/xml');
      fs.mkdirSync(dir, { recursive: true });
      for (const [name, xml] of Object.entries(FILES)) fs.writeFileSync(path.join(dir, name), xml);
      return mod;
    },
  ]);
}

module.exports = withBackupRules;
module.exports.FILES = FILES;
