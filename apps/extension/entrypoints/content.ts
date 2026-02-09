export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',

  main() {
    // Listen for messages from background/sidepanel
    browser.runtime.onMessage.addListener((message) => {
      if (message.type === 'GET_SELECTION') {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed) return { text: null };

        return {
          text: selection.toString(),
          html: getSelectionHtml(selection),
          url: window.location.href,
          title: document.title,
        };
      }
    });
  },
});

function getSelectionHtml(selection: Selection): string {
  const container = document.createElement('div');
  for (let i = 0; i < selection.rangeCount; i++) {
    container.appendChild(selection.getRangeAt(i).cloneContents());
  }
  return container.innerHTML;
}
