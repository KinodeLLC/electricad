// Close decision runner shared by the UI and its focused tests.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ElectriCADCloseSession = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  function tabsForProject(tabs, hasCurrentProject) {
    return hasCurrentProject ? tabs.filter((tab) => tab.dirty || tab.boardRead) : tabs.slice();
  }
  async function run(choice, tabs, actions) {
    if (choice === 'save') {
      await actions.saveAll();
      if (actions.hasDirty()) return false;
      await actions.finish('save');
      return true;
    }
    if (choice === 'files') {
      for (const tab of tabs) {
        if (!(await actions.saveFile(tab)) || actions.hasDirty(tab)) return false;
      }
      await actions.finish('files');
      return true;
    }
    if (choice === 'project') {
      const name = await actions.askProjectName();
      if (!name || !name.trim()) return false;
      await actions.saveProject(name.trim());
      await actions.finish('project');
      return true;
    }
    if (choice === 'discard') {
      await actions.finish('discard');
      return true;
    }
    return false;
  }
  return { run, tabsForProject };
});
