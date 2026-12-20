// JupyterLab titles look like "JupyterLab", "JupyterLab (workspace)" or
// "<document> - JupyterLab". Only that app-name segment is replaced, so a
// document called "JupyterLab-tips.ipynb" keeps its name.
const APP_NAME = /(^| - )JupyterLab(?= \(|$)/;

/** Put the brand name in a browser tab title in place of "JupyterLab". */
export function brandTitle(title: string, name: string): string {
  return title.replace(APP_NAME, (_match, prefix: string) => prefix + name);
}
