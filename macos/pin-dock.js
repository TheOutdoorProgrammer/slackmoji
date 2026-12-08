ObjC.import('Foundation');

function run(args) {
  const target = $.NSURL.fileURLWithPathIsDirectory(args[0], true).absoluteString;
  const preferences = $.NSUserDefaults.alloc.initWithSuiteName('com.apple.dock');
  const current = preferences.arrayForKey('persistent-apps');
  const apps = current.isNil() ? $.NSMutableArray.alloc.init : current.mutableCopy;
  let index = -1;
  for (let i = 0; i < apps.count; i++) {
    const tile = apps.objectAtIndex(i).objectForKey('tile-data');
    const file = tile.objectForKey('file-data');
    const url = ObjC.unwrap(file.objectForKey('_CFURLString'));
    if (url === 'file:///Applications/Slack.app/' || url === ObjC.unwrap(target) ||
        ObjC.unwrap(tile.objectForKey('bundle-identifier')) === 'com.tinyspeck.slackmacgap') { index = i; break; }
  }
  const entry = $({
    'tile-type': 'file-tile',
    'tile-data': {
      'file-data': { _CFURLString: ObjC.unwrap(target), _CFURLStringType: 15 },
      'file-label': 'Slackmoji',
      'file-type': 41,
      'bundle-identifier': 'com.tinyspeck.slackmacgap',
    },
  });
  if (index >= 0) apps.replaceObjectAtIndexWithObject(index, entry);
  else apps.addObject(entry);
  preferences.setObjectForKey(apps, 'persistent-apps');
  if (!preferences.synchronize) throw new Error('Could not save the Dock preference.');
  return 'Pinned Slackmoji in the Dock.';
}
