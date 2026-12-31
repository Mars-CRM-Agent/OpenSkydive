//! UI Automation tree of an app's main window in the AX text format, read through one
//! CacheRequest per `ax`, and the element index store the click/element ops use.

use super::apps::ResolvedApp;
use super::geom;
use super::shared::{lock, shared, Elem};
use crate::axfmt::{self, AxNode, MAX_DEPTH, MAX_ELEMENTS};
use crate::error::OpError;
use windows::core::{Interface, BSTR};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::*;

pub struct Uia {
    pub auto: IUIAutomation,
    cache: IUIAutomationCacheRequest,
}

const PROPS: [UIA_PROPERTY_ID; 20] = [
    UIA_ControlTypePropertyId,
    UIA_NamePropertyId,
    UIA_AutomationIdPropertyId,
    UIA_FullDescriptionPropertyId,
    UIA_HelpTextPropertyId,
    UIA_BoundingRectanglePropertyId,
    UIA_IsOffscreenPropertyId,
    UIA_IsValuePatternAvailablePropertyId,
    UIA_ValueValuePropertyId,
    UIA_IsRangeValuePatternAvailablePropertyId,
    UIA_RangeValueValuePropertyId,
    UIA_IsTogglePatternAvailablePropertyId,
    UIA_ToggleToggleStatePropertyId,
    UIA_IsInvokePatternAvailablePropertyId,
    UIA_IsExpandCollapsePatternAvailablePropertyId,
    UIA_IsSelectionItemPatternAvailablePropertyId,
    UIA_SelectionItemIsSelectedPropertyId,
    UIA_IsScrollPatternAvailablePropertyId,
    UIA_IsLegacyIAccessiblePatternAvailablePropertyId,
    UIA_IsTextPatternAvailablePropertyId,
];

fn prop(el: &IUIAutomationElement, id: UIA_PROPERTY_ID) -> Option<VARIANT> {
    unsafe { el.GetCachedPropertyValueEx(id, true) }.ok()
}

fn flag(el: &IUIAutomationElement, id: UIA_PROPERTY_ID) -> bool {
    prop(el, id).and_then(|v| bool::try_from(&v).ok()).unwrap_or(false)
}

fn text(el: &IUIAutomationElement, id: UIA_PROPERTY_ID) -> String {
    prop(el, id).and_then(|v| BSTR::try_from(&v).ok()).map(|b| b.to_string()).unwrap_or_default()
}

fn node_of(el: &IUIAutomationElement) -> AxNode {
    let control_type = unsafe { el.CachedControlType() }.map(|c| c.0).unwrap_or(0);
    let mut description = text(el, UIA_FullDescriptionPropertyId);
    if description.is_empty() {
        description = text(el, UIA_HelpTextPropertyId);
    }
    let value = if flag(el, UIA_IsValuePatternAvailablePropertyId) {
        Some(text(el, UIA_ValueValuePropertyId))
    } else if flag(el, UIA_IsRangeValuePatternAvailablePropertyId) {
        prop(el, UIA_RangeValueValuePropertyId).and_then(|v| f64::try_from(&v).ok()).map(axfmt::number)
    } else if flag(el, UIA_IsTogglePatternAvailablePropertyId) {
        prop(el, UIA_ToggleToggleStatePropertyId).and_then(|v| i32::try_from(&v).ok()).map(|s| axfmt::toggle_state(s).to_string())
    } else {
        None
    };
    let mut actions = Vec::new();
    for (id, name) in [
        (UIA_IsInvokePatternAvailablePropertyId, "Invoke"),
        (UIA_IsTogglePatternAvailablePropertyId, "Toggle"),
        (UIA_IsExpandCollapsePatternAvailablePropertyId, "Expand"),
        (UIA_IsSelectionItemPatternAvailablePropertyId, "Select"),
        (UIA_IsScrollPatternAvailablePropertyId, "Scroll"),
    ] {
        if flag(el, id) {
            actions.push(name);
        }
    }
    AxNode {
        control_type,
        name: unsafe { el.CachedName() }.map(|b| b.to_string()).unwrap_or_default(),
        description,
        automation_id: unsafe { el.CachedAutomationId() }.map(|b| b.to_string()).unwrap_or_default(),
        value,
        actions,
        // Which rows are chosen: the service names them when the Delete key would delete them (src/consent/act-facts.js).
        selected: flag(el, UIA_IsSelectionItemPatternAvailablePropertyId) && flag(el, UIA_SelectionItemIsSelectedPropertyId),
    }
}

/// The longest document text a look reads from one element.
const MAX_BODY: i32 = 4000;

/// A text area's whole text through its TextPattern, paragraph breaks shown as " ¶ " (the AX line format has
/// none). Word gives a document window that is not its working one an empty Value: the check before a verdict
/// read "steer-sa" as empty although it held the line asked for, and the run ended as not done (Windows test
/// machine, 2026-12-29). None when the element has no TextPattern or reads empty.
fn body(el: &IUIAutomationElement) -> Option<String> {
    if !flag(el, UIA_IsTextPatternAvailablePropertyId) {
        return None;
    }
    let tp = unsafe { el.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId) }.ok()?;
    let t = unsafe { tp.DocumentRange().and_then(|r| r.GetText(MAX_BODY)) }.ok()?.to_string();
    let t = t.replace("\r\n", "\n").replace('\r', "\n");
    let t = t.trim_end_matches('\n').split('\n').collect::<Vec<_>>().join(" ¶ ");
    (!t.trim().is_empty()).then_some(t)
}

fn visible(el: &IUIAutomationElement) -> bool {
    let off = unsafe { el.CachedIsOffscreen() }.map(|b| b.as_bool()).unwrap_or(false);
    let r = unsafe { el.CachedBoundingRectangle() }.unwrap_or_default();
    !off && r.right > r.left && r.bottom > r.top
}

fn children(el: &IUIAutomationElement) -> Vec<IUIAutomationElement> {
    let Ok(arr) = (unsafe { el.GetCachedChildren() }) else { return Vec::new() };
    let n = unsafe { arr.Length() }.unwrap_or(0);
    (0..n).filter_map(|i| unsafe { arr.GetElement(i) }.ok()).collect()
}

struct Walk {
    lines: Vec<String>,
    elements: Vec<IUIAutomationElement>,
    cut: usize,
    bodies: bool, // empty text areas are read through their TextPattern (body)
    last_body: Option<String>, // Word nests the same text three deep (document, page, body): shown once
}

impl Walk {
    fn visit(&mut self, el: &IUIAutomationElement, depth: usize) {
        if self.elements.len() >= MAX_ELEMENTS {
            self.cut += 1;
            return;
        }
        let shown = depth == 0 || visible(el);
        if shown {
            let mut node = node_of(el);
            if self.bodies && node.value.as_deref().is_none_or(str::is_empty) {
                if let Some(b) = body(el).filter(|b| self.last_body.as_ref() != Some(b)) {
                    self.last_body = Some(b.clone());
                    node.value = Some(b);
                }
            }
            self.lines.push(axfmt::format_line(depth, self.elements.len(), &node));
            self.elements.push(el.clone());
        }
        if depth >= MAX_DEPTH || (!self.bodies && unsafe { el.CachedControlType() }.ok() == Some(UIA_DocumentControlTypeId)) {
            return;
        }
        // A hidden element's children may still be on screen (zero-size containers): keep
        // walking them at the same depth.
        let next = if shown { depth + 1 } else { depth };
        for c in children(el) {
            self.visit(&c, next);
        }
    }
}

impl Uia {
    pub fn new() -> Result<Uia, OpError> {
        let auto: IUIAutomation = unsafe { CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER) }?;
        if let Ok(a2) = auto.cast::<IUIAutomation2>() {
            unsafe {
                let _ = a2.SetConnectionTimeout(2000);
                let _ = a2.SetTransactionTimeout(5000);
            }
        }
        let cache = unsafe { auto.CreateCacheRequest() }?;
        unsafe {
            for p in PROPS {
                cache.AddProperty(p)?;
            }
            cache.SetTreeScope(TreeScope_Subtree)?;
            cache.SetTreeFilter(&auto.ControlViewCondition()?)?;
        }
        Ok(Uia { auto, cache })
    }

    /// `ax`: the main window's tree; replaces this app's element indices. Text areas with an empty Value show their
    /// whole text (body), as a look does: a run bound to a Word document that was not Word's working one read it with
    /// no text, and the verdict, left with the screenshot alone, called an empty line above the new one done
    /// (scheduling bench, Windows, 2026-12-30).
    pub fn dump(&self, app: &ResolvedApp) -> Result<String, OpError> {
        let hwnd = app.hwnd.ok_or_else(|| OpError::NotFound(format!("no window for {}", app.image)))?;
        let (text, elements) = self.walk(hwnd, &app.image, true)?;
        lock(&shared().store).insert(app.pid, elements.into_iter().map(Elem).collect());
        Ok(text)
    }

    /// `ax` with `window`: another window of the app, read for looking only. The elements of the last `ax` stay
    /// the ones clicks use (src/agent/otherwins.js). Text areas show their whole text (body).
    pub fn look(&self, hwnd: windows::Win32::Foundation::HWND, image: &str) -> Result<String, OpError> {
        Ok(self.walk(hwnd, image, true)?.0)
    }

    /// A read-only browser snapshot. Chromium may expose only the first few tabs
    /// when the strip overflows. SizeOfSet on a visible tab still covers the set.
    /// Skip document descendants so controls inside the page cannot supply this count.
    pub fn browser(&self, app: &ResolvedApp) -> Result<(String, Option<i32>), OpError> {
        let hwnd = app.hwnd.ok_or_else(|| OpError::NotFound(format!("no window for {}", app.image)))?;
        let (text, elements) = self.walk(hwnd, &app.image, false)?;
        let count = elements.iter()
            .find(|el| unsafe { el.CachedControlType() }.ok() == Some(UIA_TabItemControlTypeId))
            .and_then(|el| unsafe { el.GetCurrentPropertyValueEx(UIA_SizeOfSetPropertyId, true) }.ok())
            .and_then(|v| i32::try_from(&v).ok())
            .filter(|n| *n > 0);
        Ok((text, count))
    }

    fn walk(&self, hwnd: windows::Win32::Foundation::HWND, image: &str, bodies: bool) -> Result<(String, Vec<IUIAutomationElement>), OpError> {
        let root = unsafe { self.auto.ElementFromHandle(hwnd)?.BuildUpdatedCache(&self.cache) }?;
        let mut w = Walk { lines: vec![axfmt::header(&geom::title(hwnd), image)], elements: Vec::new(), cut: 0, bodies, last_body: None };
        w.visit(&root, 0);
        if w.cut > 0 {
            w.lines.push(axfmt::cut_note(w.cut));
        }
        Ok((w.lines.join("\n"), w.elements))
    }

    /// `typetarget`: the element with the keyboard focus, when it belongs to this app: (found, is a password box,
    /// localized control type). A background window holds no keyboard focus, so it reports not found.
    pub fn focus(&self, app: &ResolvedApp) -> Result<(bool, bool, String), OpError> {
        let Ok(el) = (unsafe { self.auto.GetFocusedElement() }) else { return Ok((false, false, String::new())) };
        let pid = unsafe { el.CurrentProcessId() }.unwrap_or(0) as u32;
        if pid != app.pid {
            return Ok((false, false, String::new()));
        }
        let secure = unsafe { el.CurrentIsPassword() }.map(|b| b.as_bool()).unwrap_or(false);
        let role = unsafe { el.CurrentLocalizedControlType() }.map(|b| b.to_string()).unwrap_or_default();
        Ok((true, secure, role))
    }

    pub fn element(&self, pid: u32, index: i64) -> Result<IUIAutomationElement, OpError> {
        let store = lock(&shared().store);
        let list = store.get(&pid).ok_or_else(|| OpError::NotFound("no ax of this app yet".into()))?;
        usize::try_from(index)
            .ok()
            .and_then(|i| list.get(i))
            .map(|e| e.0.clone())
            .ok_or_else(|| OpError::NotFound(format!("element {index} not in the last ax")))
    }

    /// First element of the last `ax` whose AutomationId equals `id`, else whose name contains `text`.
    pub fn find(&self, pid: u32, id: Option<&str>, text: Option<&str>) -> Result<IUIAutomationElement, OpError> {
        let list: Vec<IUIAutomationElement> = lock(&shared().store)
            .get(&pid)
            .ok_or_else(|| OpError::NotFound("no ax of this app yet".into()))?
            .iter()
            .map(|e| e.0.clone())
            .collect();
        let by_id = id.and_then(|id| list.iter().find(|e| unsafe { e.CachedAutomationId() }.is_ok_and(|b| b.to_string() == id)));
        let by_text = || {
            let t = text?.to_lowercase();
            list.iter().find(|e| unsafe { e.CachedName() }.is_ok_and(|b| b.to_string().to_lowercase().contains(&t)))
        };
        by_id.or_else(by_text).cloned().ok_or_else(|| OpError::NotFound("no element matches want".into()))
    }

    /// Drops the indices of apps that quit.
    pub fn prune(alive: impl Fn(u32) -> bool) {
        lock(&shared().store).retain(|pid, _| alive(*pid));
    }
}

/// Centre of an element, live, in virtual-screen physical pixels, with its label.
pub fn centre(el: &IUIAutomationElement) -> Result<(f64, f64, String), OpError> {
    let r = unsafe { el.CurrentBoundingRectangle() }?;
    if r.right <= r.left || r.bottom <= r.top {
        return Err(OpError::NotFound("element has no size on screen".into()));
    }
    let label = unsafe { el.CurrentName() }.map(|b| b.to_string()).unwrap_or_default();
    Ok(((r.left + r.right) as f64 / 2.0, (r.top + r.bottom) as f64 / 2.0, label))
}
