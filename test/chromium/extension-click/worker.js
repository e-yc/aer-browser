// Pressed: say so on the button, where the test can see it.
chrome.action.onClicked.addListener(() => chrome.action.setBadgeText({ text: "hi" }));
