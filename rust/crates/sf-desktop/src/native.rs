//! Native desktop adapters: a shared command queue, macOS status-bar tray,
//! Carbon global shortcuts, and notification delivery via `osascript`.

use eframe::egui;
use sf_core::{DesktopCommand, ShortcutAction, TrayMenuItem};
use std::sync::Mutex;

static PENDING: Mutex<Vec<DesktopCommand>> = Mutex::new(Vec::new());
static REPAINT: Mutex<Option<egui::Context>> = Mutex::new(None);

pub fn push_command(command: DesktopCommand) {
    if let Ok(mut queue) = PENDING.lock() {
        queue.push(command);
    }
    request_repaint();
}

pub fn take_commands() -> Vec<DesktopCommand> {
    PENDING
        .lock()
        .map(|mut queue| std::mem::take(&mut *queue))
        .unwrap_or_default()
}

pub fn set_repaint_context(ctx: &egui::Context) {
    if let Ok(mut slot) = REPAINT.lock() {
        *slot = Some(ctx.clone());
    }
}

pub fn request_repaint() {
    if let Ok(slot) = REPAINT.lock() {
        if let Some(ctx) = slot.as_ref() {
            ctx.request_repaint();
        }
    }
}

pub fn command_for_shortcut(action: ShortcutAction) -> DesktopCommand {
    match action {
        ShortcutAction::NewTask => DesktopCommand::OpenSpotlight {
            mode: sf_core::SpotlightMode::Task,
        },
        ShortcutAction::NewJournalEntry => DesktopCommand::OpenSpotlight {
            mode: sf_core::SpotlightMode::Journal,
        },
        ShortcutAction::AskCoach => DesktopCommand::OpenSpotlight {
            mode: sf_core::SpotlightMode::Coach,
        },
        ShortcutAction::ToggleWidget => DesktopCommand::ToggleWidget,
        ShortcutAction::ShowMain => DesktopCommand::OpenMain,
    }
}

pub fn menu_key_equivalent(accelerator: &str) -> Option<(String, usize)> {
    let mut key: Option<String> = None;
    let mut mask = 0usize;
    for part in accelerator.split('+') {
        match part.trim().to_ascii_lowercase().as_str() {
            "commandorcontrol" | "command" | "cmd" => mask |= 1 << 20,
            "control" | "ctrl" => mask |= 1 << 18,
            "shift" => mask |= 1 << 17,
            "alt" | "option" => mask |= 1 << 19,
            other => {
                let mut chars = other.chars();
                let character = chars.next()?;
                if chars.next().is_some() {
                    return None;
                }
                key = Some(character.to_string());
            }
        }
    }
    Some((key?, mask))
}

pub fn applescript_escape(text: &str) -> String {
    text.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', " ")
        .replace('\r', " ")
}

pub fn notify(title: &str, body: &str) {
    #[cfg(target_os = "macos")]
    {
        let script = format!(
            "display notification \"{}\" with title \"{}\"",
            applescript_escape(body),
            applescript_escape(title)
        );
        if let Ok(mut child) = std::process::Command::new("osascript")
            .arg("-e")
            .arg(script)
            .spawn()
        {
            std::thread::spawn(move || {
                let _ = child.wait();
            });
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (title, body);
    }
}

pub const CARBON_CMD_KEY: u32 = 0x0100;
pub const CARBON_SHIFT_KEY: u32 = 0x0200;
pub const CARBON_OPTION_KEY: u32 = 0x0800;
pub const CARBON_CONTROL_KEY: u32 = 0x1000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ParsedAccelerator {
    pub modifiers: u32,
    pub key_code: u32,
}

pub fn key_code_for(name: &str) -> Option<u32> {
    Some(match name.to_uppercase().as_str() {
        "A" => 0,
        "S" => 1,
        "D" => 2,
        "F" => 3,
        "H" => 4,
        "G" => 5,
        "Z" => 6,
        "X" => 7,
        "C" => 8,
        "V" => 9,
        "B" => 11,
        "Q" => 12,
        "W" => 13,
        "E" => 14,
        "R" => 15,
        "Y" => 16,
        "T" => 17,
        "O" => 31,
        "U" => 32,
        "I" => 34,
        "P" => 35,
        "L" => 37,
        "J" => 38,
        "K" => 40,
        "N" => 45,
        "M" => 46,
        "SPACE" => 49,
        "1" => 18,
        "2" => 19,
        "3" => 20,
        "4" => 21,
        "5" => 23,
        "6" => 22,
        "7" => 26,
        "8" => 28,
        "9" => 25,
        "0" => 29,
        _ => return None,
    })
}

pub fn parse_accelerator(accelerator: &str) -> Option<ParsedAccelerator> {
    let mut modifiers = 0u32;
    let mut key = None;
    for part in accelerator.split('+') {
        let token = part.trim();
        if token.is_empty() {
            continue;
        }
        match token.to_uppercase().as_str() {
            "COMMANDORCONTROL" | "COMMAND" | "CMD" | "META" | "SUPER" => modifiers |= CARBON_CMD_KEY,
            "CONTROL" | "CTRL" => modifiers |= CARBON_CONTROL_KEY,
            "SHIFT" => modifiers |= CARBON_SHIFT_KEY,
            "ALT" | "OPTION" => modifiers |= CARBON_OPTION_KEY,
            _ => key = key_code_for(token),
        }
    }
    let key_code = key?;
    if modifiers == 0 {
        return None;
    }
    Some(ParsedAccelerator { modifiers, key_code })
}

/// Picks the `superfocus://` URL out of a command line (macOS passes it as an
/// argument when the app is launched from a link).
pub fn deep_link_from_args(args: impl IntoIterator<Item = String>) -> Option<String> {
    args.into_iter()
        .find(|arg| arg.trim().starts_with("superfocus://"))
        .map(|arg| arg.trim().to_string())
}

static DEEP_LINKS: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Queues a deep link for the running app to route on its next frame.
pub fn push_deep_link(url: &str) {
    if let Ok(mut queue) = DEEP_LINKS.lock() {
        queue.push(url.to_string());
    }
    request_repaint();
}

pub fn take_deep_links() -> Vec<String> {
    DEEP_LINKS
        .lock()
        .map(|mut queue| std::mem::take(&mut *queue))
        .unwrap_or_default()
}

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use objc2::rc::Retained;
    use objc2::runtime::{NSObject, NSObjectProtocol};
    use objc2::{define_class, msg_send, sel, AllocAnyThread, MainThreadMarker};
    use objc2_app_kit::{
        NSImage, NSMenu, NSMenuItem, NSStatusBar, NSStatusItem, NSVariableStatusItemLength,
        NSEventModifierFlags,
    };
    use objc2_foundation::NSString;

    static MENU_COMMANDS: Mutex<Vec<(String, DesktopCommand)>> = Mutex::new(Vec::new());

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "SFTrayTarget"]
        struct TrayTarget;

        impl TrayTarget {
            #[unsafe(method(onMenuItem:))]
            fn on_menu_item(&self, sender: &NSMenuItem) {
                let Some(object) = sender.representedObject() else {
                    return;
                };
                let Ok(id) = object.downcast::<NSString>() else {
                    return;
                };
                let id = id.to_string();
                let command = MENU_COMMANDS.lock().ok().and_then(|map| {
                    map.iter()
                        .rev()
                        .find(|(key, _)| key == &id)
                        .map(|(_, command)| command.clone())
                });
                if let Some(command) = command {
                    push_command(command);
                }
            }
        }

        unsafe impl NSObjectProtocol for TrayTarget {}
    );

    pub struct Tray {
        item: Retained<NSStatusItem>,
        target: Retained<TrayTarget>,
        has_image: bool,
    }

    fn collect_commands(items: &[TrayMenuItem], map: &mut Vec<(String, DesktopCommand)>) {
        for item in items {
            match item {
                TrayMenuItem::Item {
                    id, command: Some(command), ..
                }
                | TrayMenuItem::Checkbox {
                    id, command: Some(command), ..
                }
                | TrayMenuItem::Radio {
                    id, command: Some(command), ..
                } => {
                    map.push((id.clone(), command.clone()));
                }
                TrayMenuItem::Submenu { items, .. } => collect_commands(items, map),
                _ => {}
            }
        }
    }

    fn apply_accelerator(entry: &NSMenuItem, accelerator: Option<&str>) {
        let Some((key, mask)) = accelerator.and_then(menu_key_equivalent) else {
            return;
        };
        entry.setKeyEquivalent(&NSString::from_str(&key));
        entry.setKeyEquivalentModifierMask(NSEventModifierFlags(mask as _));
    }

    fn add_items(menu: &NSMenu, items: &[TrayMenuItem], mtm: MainThreadMarker, target: &TrayTarget) {
        for item in items {
            match item {
                TrayMenuItem::Separator => {
                    let sep = NSMenuItem::separatorItem(mtm);
                    menu.addItem(&sep);
                }
                TrayMenuItem::Label { label } => {
                    let entry = NSMenuItem::new(mtm);
                    entry.setTitle(&NSString::from_str(label));
                    entry.setEnabled(false);
                    menu.addItem(&entry);
                }
                TrayMenuItem::Item {
                    id,
                    label,
                    accelerator,
                    command,
                    enabled,
                } => {
                    let entry = NSMenuItem::new(mtm);
                    entry.setTitle(&NSString::from_str(label));
                    entry.setEnabled(*enabled && command.is_some());
                    apply_accelerator(&entry, accelerator.as_deref());
                    attach_action(&entry, id, command.as_ref(), mtm, target);
                    menu.addItem(&entry);
                }
                TrayMenuItem::Checkbox {
                    id,
                    label,
                    checked,
                    accelerator,
                    command,
                } => {
                    let entry = NSMenuItem::new(mtm);
                    entry.setTitle(&NSString::from_str(label));
                    entry.setState(if *checked { 1 } else { 0 });
                    entry.setEnabled(command.is_some());
                    apply_accelerator(&entry, accelerator.as_deref());
                    attach_action(&entry, id, command.as_ref(), mtm, target);
                    menu.addItem(&entry);
                }
                TrayMenuItem::Radio {
                    id,
                    label,
                    checked,
                    command,
                } => {
                    let entry = NSMenuItem::new(mtm);
                    entry.setTitle(&NSString::from_str(label));
                    entry.setState(if *checked { 1 } else { 0 });
                    entry.setEnabled(command.is_some());
                    attach_action(&entry, id, command.as_ref(), mtm, target);
                    menu.addItem(&entry);
                }
                TrayMenuItem::Submenu { label, items, .. } => {
                    let entry = NSMenuItem::new(mtm);
                    entry.setTitle(&NSString::from_str(label));
                    let submenu = NSMenu::new(mtm);
                    submenu.setAutoenablesItems(false);
                    add_items(&submenu, items, mtm, target);
                    entry.setSubmenu(Some(&submenu));
                    menu.addItem(&entry);
                }
            }
        }
    }

    fn attach_action(
        entry: &NSMenuItem,
        id: &str,
        command: Option<&DesktopCommand>,
        mtm: MainThreadMarker,
        target: &TrayTarget,
    ) {
        let _ = mtm;
        if command.is_none() {
            return;
        }
        let represented = NSString::from_str(id);
        unsafe {
            entry.setRepresentedObject(Some(&represented));
            entry.setTarget(Some(target));
            entry.setAction(Some(sel!(onMenuItem:)));
        }
    }

    impl Tray {
        pub fn new() -> Option<Self> {
            let mtm = MainThreadMarker::new()?;
            let bar = NSStatusBar::systemStatusBar();
            let item = bar.statusItemWithLength(NSVariableStatusItemLength);
            item.setVisible(false);
            let image = NSImage::imageWithSystemSymbolName_accessibilityDescription(
                &NSString::from_str("timer"),
                Some(&NSString::from_str("Superfocus")),
            );
            let has_image = image.is_some();
            if let Some(image) = image {
                image.setTemplate(true);
                if let Some(button) = item.button(mtm) {
                    button.setImage(Some(&image));
                }
            }
            let alloc = TrayTarget::alloc().set_ivars(());
            let target: Retained<TrayTarget> = unsafe { msg_send![super(alloc), init] };
            let _ = mtm;
            Some(Self {
                item,
                target,
                has_image,
            })
        }

        #[allow(deprecated)]
        pub fn apply(&mut self, title: &str, tooltip: &str, items: &[TrayMenuItem]) {
            let Some(mtm) = MainThreadMarker::new() else {
                return;
            };
            self.item.setVisible(true);
            let fallback = if title.is_empty() && !self.has_image {
                "\u{25D4}"
            } else {
                title
            };
            self.item.setTitle(Some(&NSString::from_str(fallback)));
            self.item.setToolTip(Some(&NSString::from_str(tooltip)));
            let mut map = Vec::new();
            collect_commands(items, &mut map);
            if let Ok(mut guard) = MENU_COMMANDS.lock() {
                *guard = map;
            }
            let menu = NSMenu::new(mtm);
            menu.setAutoenablesItems(false);
            add_items(&menu, items, mtm, &self.target);
            self.item.setMenu(Some(&menu));
        }
    }

    mod carbon {
        use super::super::*;
        use std::ffi::c_void;

        type OSStatus = i32;
        type EventRef = *mut c_void;
        type EventTargetRef = *mut c_void;
        type EventHandlerRef = *mut c_void;
        type EventHandlerCallRef = *mut c_void;

        #[repr(C)]
        #[derive(Clone, Copy)]
        struct EventHotKeyID {
            signature: u32,
            id: u32,
        }

        #[repr(C)]
        struct EventTypeSpec {
            event_class: u32,
            event_kind: u32,
        }

        const EVENT_CLASS_KEYBOARD: u32 = 0x6B65_7962;
        const EVENT_HOTKEY_PRESSED: u32 = 5;
        const EVENT_PARAM_DIRECT_OBJECT: u32 = 0x2D2D_2D2D;
        const TYPE_EVENT_HOTKEY_ID: u32 = 0x686B_6964;
        const HOTKEY_SIGNATURE: u32 = 0x5346_7348;

        #[link(name = "Carbon", kind = "framework")]
        extern "C" {
            fn GetApplicationEventTarget() -> EventTargetRef;
            fn InstallEventHandler(
                target: EventTargetRef,
                handler: Option<
                    unsafe extern "C" fn(EventHandlerCallRef, EventRef, *mut c_void) -> OSStatus,
                >,
                num_types: usize,
                list: *const EventTypeSpec,
                user_data: *mut c_void,
                out_ref: *mut EventHandlerRef,
            ) -> OSStatus;
            fn RegisterEventHotKey(
                hot_key_code: u32,
                modifiers: u32,
                id: EventHotKeyID,
                target: EventTargetRef,
                options: u32,
                out_ref: *mut *mut c_void,
            ) -> OSStatus;
            fn GetEventParameter(
                event: EventRef,
                name: u32,
                desired_type: u32,
                actual_type: *mut u32,
                max_size: usize,
                actual_size: *mut usize,
                data: *mut c_void,
            ) -> OSStatus;
            fn UnregisterEventHotKey(hot_key: *mut c_void) -> OSStatus;
        }

        static HOTKEYS: Mutex<Vec<(u32, ShortcutAction)>> = Mutex::new(Vec::new());

        unsafe extern "C" fn hotkey_handler(
            _call: EventHandlerCallRef,
            event: EventRef,
            _user_data: *mut c_void,
        ) -> OSStatus {
            let mut hotkey_id = EventHotKeyID { signature: 0, id: 0 };
            let status = GetEventParameter(
                event,
                EVENT_PARAM_DIRECT_OBJECT,
                TYPE_EVENT_HOTKEY_ID,
                std::ptr::null_mut(),
                std::mem::size_of::<EventHotKeyID>(),
                std::ptr::null_mut(),
                &mut hotkey_id as *mut EventHotKeyID as *mut c_void,
            );
            if status != 0 {
                return status;
            }
            let action = HOTKEYS.lock().ok().and_then(|map| {
                map.iter()
                    .find(|(id, _)| *id == hotkey_id.id)
                    .map(|(_, action)| *action)
            });
            if let Some(action) = action {
                push_command(command_for_shortcut(action));
            }
            0
        }

        pub struct CarbonShortcuts {
            refs: Vec<*mut c_void>,
            registered: Vec<(ShortcutAction, bool)>,
        }

        impl CarbonShortcuts {
            pub fn new() -> Self {
                Self {
                    refs: Vec::new(),
                    registered: Vec::new(),
                }
            }

            pub fn registered(&self) -> &[(ShortcutAction, bool)] {
                &self.registered
            }

            pub fn register_defaults(&mut self) -> Vec<(ShortcutAction, bool)> {
                unsafe {
                    let spec = EventTypeSpec {
                        event_class: EVENT_CLASS_KEYBOARD,
                        event_kind: EVENT_HOTKEY_PRESSED,
                    };
                    let mut handler_ref: EventHandlerRef = std::ptr::null_mut();
                    InstallEventHandler(
                        GetApplicationEventTarget(),
                        Some(hotkey_handler),
                        1,
                        &spec,
                        std::ptr::null_mut(),
                        &mut handler_ref,
                    );
                }
                let map = sf_core::default_shortcuts(cfg!(target_os = "macos"));
                let mut registrar = Registrar {
                    refs: &mut self.refs,
                    next_id: 1,
                };
                self.registered = sf_core::register_shortcuts(&mut registrar, &map);
                self.registered.clone()
            }
        }

        impl Drop for CarbonShortcuts {
            fn drop(&mut self) {
                unsafe {
                    for reference in self.refs.drain(..) {
                        UnregisterEventHotKey(reference);
                    }
                }
            }
        }

        struct Registrar<'a> {
            refs: &'a mut Vec<*mut c_void>,
            next_id: u32,
        }

        impl sf_core::ShortcutRegistrar for Registrar<'_> {
            fn register(&mut self, accelerator: &str, action: ShortcutAction) -> bool {
                let Some(parsed) = parse_accelerator(accelerator) else {
                    return false;
                };
                let id = self.next_id;
                let hotkey_id = EventHotKeyID {
                    signature: HOTKEY_SIGNATURE,
                    id,
                };
                let mut hotkey_ref: *mut c_void = std::ptr::null_mut();
                let status = unsafe {
                    RegisterEventHotKey(
                        parsed.key_code,
                        parsed.modifiers,
                        hotkey_id,
                        GetApplicationEventTarget(),
                        0,
                        &mut hotkey_ref,
                    )
                };
                if status != 0 {
                    return false;
                }
                self.refs.push(hotkey_ref);
                if let Ok(mut map) = HOTKEYS.lock() {
                    map.push((id, action));
                }
                self.next_id += 1;
                true
            }
        }
    }

    pub use carbon::CarbonShortcuts as NativeShortcuts;

    mod url_events {
        use super::super::*;
        use objc2::rc::Retained;
        use objc2::runtime::{AnyClass, AnyObject, NSObject, NSObjectProtocol};
        use objc2::{define_class, msg_send, sel, AllocAnyThread, MainThreadMarker};
        use objc2_foundation::NSAppleEventDescriptor;

        // 'GURL' / 'GURL' / '----' as four-char codes; objc2-core-services is not
        // available offline, so the constants are spelled out here.
        const K_INTERNET_EVENT_CLASS: u32 = 0x4755_524C;
        const K_AE_GET_URL: u32 = 0x4755_524C;
        const KEY_DIRECT_OBJECT: u32 = 0x2D2D_2D2D;

        define_class!(
            #[unsafe(super(NSObject))]
            #[name = "SFUrlEventHandler"]
            struct UrlEventHandler;

            impl UrlEventHandler {
                #[unsafe(method(handleGetURLEvent:withReplyEvent:))]
                fn handle_get_url_event(&self, event: &AnyObject, _reply: &AnyObject) {
                    let descriptor: Option<Retained<NSAppleEventDescriptor>> = unsafe {
                        msg_send![event, paramDescriptorForKeyword: KEY_DIRECT_OBJECT]
                    };
                    let Some(descriptor) = descriptor else {
                        return;
                    };
                    let Some(url) = descriptor.stringValue() else {
                        return;
                    };
                    push_deep_link(&url.to_string());
                }
            }

            unsafe impl NSObjectProtocol for UrlEventHandler {}
        );

        static HANDLER: Mutex<Option<Retained<UrlEventHandler>>> = Mutex::new(None);

        /// Installs the Apple Event handler that receives `superfocus://` links
        /// while the app is running. Needs no Info.plist; macOS delivers the
        /// event once the app is registered with the scheme.
        pub fn install() -> bool {
            let Some(mtm) = MainThreadMarker::new() else {
                return false;
            };
            let alloc = UrlEventHandler::alloc().set_ivars(());
            let handler: Retained<UrlEventHandler> = unsafe { msg_send![super(alloc), init] };
            let Some(manager_class) = AnyClass::get(c"NSAppleEventManager") else {
                return false;
            };
            let manager: *mut AnyObject = unsafe {
                msg_send![manager_class, sharedAppleEventManager]
            };
            if manager.is_null() {
                return false;
            }
            let _: () = unsafe {
                msg_send![
                    manager,
                    setEventHandler: &*handler,
                    andSelector: sel!(handleGetURLEvent:withReplyEvent:),
                    forEventClass: K_INTERNET_EVENT_CLASS,
                    andEventID: K_AE_GET_URL
                ]
            };
            if let Ok(mut slot) = HANDLER.lock() {
                *slot = Some(handler);
            }
            let _ = mtm;
            true
        }
    }

    pub fn install_url_handler() -> bool {
        url_events::install()
    }
}

#[cfg(not(target_os = "macos"))]
mod fallback {
    use super::*;

    pub struct Tray;

    impl Tray {
        pub fn new() -> Option<Self> {
            None
        }

        pub fn apply(&mut self, _title: &str, _tooltip: &str, _items: &[TrayMenuItem]) {}
    }

    pub struct NativeShortcuts {
        registered: Vec<(ShortcutAction, bool)>,
    }

    impl NativeShortcuts {
        pub fn new() -> Self {
            Self {
                registered: Vec::new(),
            }
        }

        pub fn registered(&self) -> &[(ShortcutAction, bool)] {
            &self.registered
        }

        pub fn register_defaults(&mut self) -> Vec<(ShortcutAction, bool)> {
            self.registered = sf_core::SHORTCUT_ACTIONS
                .iter()
                .map(|action| (*action, false))
                .collect();
            self.registered.clone()
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub use fallback::{NativeShortcuts, Tray};

#[cfg(target_os = "macos")]
pub use macos::{install_url_handler, NativeShortcuts, Tray};

#[cfg(not(target_os = "macos"))]
pub fn install_url_handler() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deep_link_is_picked_from_command_line_arguments() {
        let args = vec!["--data".to_string(), "/tmp/store.json".to_string(), "superfocus://report/abc".to_string()];
        assert_eq!(deep_link_from_args(args), Some("superfocus://report/abc".to_string()));
        assert_eq!(deep_link_from_args(vec!["--version".to_string()]), None);
    }

    #[test]
    fn queued_deep_links_drain_in_order() {
        let _ = take_deep_links();
        push_deep_link("superfocus://coach?report=r1");
        push_deep_link("superfocus://stats");
        assert_eq!(take_deep_links(), vec!["superfocus://coach?report=r1".to_string(), "superfocus://stats".to_string()]);
        assert!(take_deep_links().is_empty());
    }

    #[test]
    fn builds_menu_key_equivalents_from_accelerators() {
        assert_eq!(
            menu_key_equivalent("CommandOrControl+Shift+A"),
            Some(("a".to_string(), (1 << 20) | (1 << 17)))
        );
        assert_eq!(
            menu_key_equivalent("CommandOrControl+Shift+F"),
            Some(("f".to_string(), (1 << 20) | (1 << 17)))
        );
        assert_eq!(
            menu_key_equivalent("CommandOrControl+Shift+S"),
            Some(("s".to_string(), (1 << 20) | (1 << 17)))
        );
        assert_eq!(menu_key_equivalent("Alt+X"), Some(("x".to_string(), 1 << 19)));
        assert_eq!(menu_key_equivalent("Shift+"), None);
        assert_eq!(menu_key_equivalent("Hyper+AB"), None);
    }

    #[test]
    fn parses_shortcut_accelerators() {
        let quick = parse_accelerator("CommandOrControl+Shift+A").expect("parse");
        assert_eq!(quick.modifiers, CARBON_CMD_KEY | CARBON_SHIFT_KEY);
        assert_eq!(quick.key_code, 0);
        let coach = parse_accelerator("CommandOrControl+Control+C").expect("parse");
        assert_eq!(coach.modifiers, CARBON_CMD_KEY | CARBON_CONTROL_KEY);
        assert_eq!(coach.key_code, 8);
        let journal = parse_accelerator("CommandOrControl+Shift+J").expect("parse");
        assert_eq!(journal.key_code, 38);
        let widget = parse_accelerator("CommandOrControl+Shift+F").expect("parse");
        assert_eq!(widget.key_code, 3);
        let main = parse_accelerator("CommandOrControl+Shift+S").expect("parse");
        assert_eq!(main.key_code, 1);
        let alt = parse_accelerator("Alt+Shift+C").expect("parse");
        assert_eq!(alt.modifiers, CARBON_OPTION_KEY | CARBON_SHIFT_KEY);
        assert!(parse_accelerator("A").is_none());
        assert_eq!(parse_accelerator("Shift+A").map(|item| item.modifiers), Some(CARBON_SHIFT_KEY));
        assert!(parse_accelerator("CommandOrControl+Shift+??").is_none());
    }

    #[test]
    fn shortcuts_map_to_commands() {
        assert_eq!(
            command_for_shortcut(ShortcutAction::NewTask),
            DesktopCommand::OpenSpotlight {
                mode: sf_core::SpotlightMode::Task
            }
        );
        assert_eq!(
            command_for_shortcut(ShortcutAction::ToggleWidget),
            DesktopCommand::ToggleWidget
        );
        assert_eq!(command_for_shortcut(ShortcutAction::ShowMain), DesktopCommand::OpenMain);
    }

    #[test]
    fn queue_round_trips_commands() {
        let _ = take_commands();
        push_command(DesktopCommand::ToggleWidget);
        push_command(DesktopCommand::OpenMain);
        assert_eq!(take_commands(), vec![DesktopCommand::ToggleWidget, DesktopCommand::OpenMain]);
        assert!(take_commands().is_empty());
    }

    #[test]
    fn escapes_applescript_strings() {
        assert_eq!(applescript_escape("Say \"hi\" \\ now"), "Say \\\"hi\\\" \\\\ now");
        assert_eq!(applescript_escape("line\nbreak"), "line break");
    }
}
