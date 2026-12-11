//mcjs-module {"id":"hello-js","name":"Hello JS","version":"1","core":"core@1","entry":"hello-js.js","type":"js","description":"Says hello in chat when a world starts."}

export function activate(api) {
  api.onWorldStart(() => {
    api.chat('Hello from the hello-js module.');
  });
}
