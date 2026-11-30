// Screenshots of the two screens that changed when individual files became a source, in light and dark, at 1180x820:
//   design/final/built/files-welcome-<theme>.png   the welcome screen with "Or choose individual files" and the drop hint
//   design/final/built/files-about-<theme>.png     "What Cloak does" with three files chosen
// Made-up files only. Nothing is sent anywhere.
//
//   xvfb-run -a -s "-screen 0 1400x1000x24" node design/final/checks/shoot-files.cjs
const path = require('path');
const fs = require('fs');
const os = require('os');
const local = path.resolve(__dirname, '..', '..', '..', 'local');
const { _electron: electron } = require(path.join(local, 'node_modules', 'playwright-core'));
const electronPath = require(path.join(local, 'node_modules', 'electron'));
const out = path.resolve(__dirname, '..', 'built');
fs.mkdirSync(out, { recursive: true });

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloak-shots-files-'));
  const files = [];
  for (const [dir, name, text] of [['Client papers', 'Letter of demand.txt', 'Made-up letter to Encik Ali bin Abu.\n'], ['Other side', 'Reply.txt', 'Made-up reply from Puan Mariam binti Hassan.\n'], ['Other side', 'Letter of demand.txt', 'Made-up second copy.\n']]) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    const f = path.join(root, dir, name);
    fs.writeFileSync(f, text);
    files.push(f);
  }
  const app = await electron.launch({
    executablePath: electronPath,
    args: [local, '--no-sandbox'],
    env: { ...process.env, CLOAK_TEST_PICKS: JSON.stringify([files]), CLOAK_TEST_USER_DATA: path.join(root, 'userdata') },
  });
  const page = await app.firstWindow();
  const setTheme = async (t) => { await app.evaluate(({ nativeTheme }, theme) => { nativeTheme.themeSource = theme; }, t); await page.emulateMedia({ colorScheme: t }); };
  const shoot = async (name) => {
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      await page.waitForTimeout(1500);
      await page.screenshot({ path: path.join(out, `files-${name}-${theme}.png`) });
    }
    await setTheme('light');
  };
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1180, 820));
  await page.waitForSelector('#full-name');
  await page.fill('#full-name', 'Reviewer Example');
  await page.click('#save-name');
  await page.waitForSelector('#go-files');
  await page.waitForTimeout(5000); // the welcome appears one piece at a time
  await shoot('welcome');
  await page.click('#go-files');
  await page.waitForSelector('#chosen-files');
  await shoot('about');
  await app.close();
})();
