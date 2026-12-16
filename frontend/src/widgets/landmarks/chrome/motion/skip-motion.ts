type MilumeWindow = Window & {
  __milumeSkipMotion?: boolean;
  __milumeApplySkipMotion?: () => void;
  __milumeSkipAnimations?: boolean;
};

function applySkipMotion() {
  const w = window as MilumeWindow;
  w.__milumeSkipAnimations = true;
  document.documentElement.dataset.milumeSkipAnimations = "true";
}

if (typeof window !== "undefined") {
  const w = window as MilumeWindow;
  w.__milumeApplySkipMotion = applySkipMotion;
  if (w.__milumeSkipMotion === true) applySkipMotion();
}
