//! The pen on Linux. WebKitGTK hands a stylus to the page as a mouse (`pointerType` `mouse`, the
//! eraser end too), so the editors could not tell it from one. GTK knows the tool of every event,
//! as RInk reads it: the shell watches the webview's events and tells the page which tool the
//! pointer is whenever it changes, in `window.__quantusPointerTool` (`pen`, `eraser` or `mouse`),
//! and with a `quantus-pointer-tool` event on `window`. `desktop/src/ink/device.ts` reads it.

use std::cell::Cell;
use std::rc::Rc;

use gtk::gdk::{self, DeviceToolType, EventMask, EventType, InputSource};
use gtk::glib::Propagation;
use gtk::prelude::*;
use webkit2gtk::{LoadEvent, WebView, WebViewExt};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Tool {
    Mouse,
    Pen,
    Eraser,
}

impl Tool {
    fn name(self) -> &'static str {
        match self {
            Tool::Mouse => "mouse",
            Tool::Pen => "pen",
            Tool::Eraser => "eraser",
        }
    }
}

/// The tool of a pointer event; `None` for other events and for touch, which the page sees as
/// touch anyway. A pen out of range is the mouse again.
fn tool_of(event: &gdk::Event) -> Option<Tool> {
    match event.event_type() {
        EventType::ProximityOut => return Some(Tool::Mouse),
        EventType::MotionNotify | EventType::ButtonPress | EventType::ButtonRelease | EventType::ProximityIn | EventType::EnterNotify => {}
        _ => return None,
    }
    match event.device_tool().map(|tool| tool.tool_type()) {
        Some(DeviceToolType::Eraser) => return Some(Tool::Eraser),
        Some(DeviceToolType::Pen | DeviceToolType::Pencil | DeviceToolType::Brush | DeviceToolType::Airbrush) => return Some(Tool::Pen),
        _ => {}
    }
    match event.source_device()?.source() {
        InputSource::Pen => Some(Tool::Pen),
        InputSource::Eraser => Some(Tool::Eraser),
        InputSource::Touchscreen => None,
        _ => Some(Tool::Mouse),
    }
}

/// Watches `webview`'s pointer events and tells its page the tool whenever it changes. GTK calls
/// this handler before WebKit's own, so the page knows the tool before the event reaches it.
pub fn watch(webview: &WebView) {
    webview.add_events(EventMask::PROXIMITY_IN_MASK | EventMask::PROXIMITY_OUT_MASK);
    let told = Rc::new(Cell::new(Tool::Mouse));
    let seen = told.clone();
    webview.connect_event(move |webview, event| {
        if let Some(tool) = tool_of(event).filter(|&tool| tool != seen.get()) {
            seen.set(tool);
            let script = format!(
                "window.__quantusPointerTool = '{}'; window.dispatchEvent(new Event('quantus-pointer-tool'));",
                tool.name()
            );
            webview.evaluate_javascript(&script, None, None, None::<&gtk::gio::Cancellable>, |_| {});
        }
        Propagation::Proceed
    });
    // A page loaded anew knows nothing yet: the next event tells it.
    webview.connect_load_changed(move |_, load| {
        if load == LoadEvent::Committed {
            told.set(Tool::Mouse);
        }
    });
}
