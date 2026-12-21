import AppKit
import Carbon
import Foundation

extension AppDelegate {
    func registerHotKeys() {
        var eventSpec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), carbonHotKeyHandler, 1, &eventSpec, nil, nil)

        // Option+Space (kVK_Space = 49) -> Toggle panel
        let id1 = EventHotKeyID(signature: OSType(0x534B5942), id: 1) // 'SKYB'
        RegisterEventHotKey(UInt32(kVK_Space), UInt32(optionKey), id1, GetApplicationEventTarget(), 0, &hotKeyRefToggle)

        // Option+Escape (kVK_Escape = 53) -> Global Emergency Stop
        let id2 = EventHotKeyID(signature: OSType(0x534B5942), id: 2)
        RegisterEventHotKey(UInt32(kVK_Escape), UInt32(optionKey), id2, GetApplicationEventTarget(), 0, &hotKeyRefStop)
    }

    func togglePanel() {
        if panel.isVisible && panel.isKeyWindow {
            panel.orderOut(nil)
        } else {
            showPanel(focus: true)
        }
    }

    func showPanel(focus: Bool) {
        panel.makeKeyAndOrderFront(nil)
        if focus {
            NSApp.activate(ignoringOtherApps: false)
            panel.makeFirstResponder(inputField)
        }
        resizePanelToFit()
    }

    // MARK: Actions

    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if textView.hasMarkedText() { return false }
        if commandSelector == #selector(NSResponder.insertNewline(_:)) {
            handleSend()
            return true
        }
        if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
            handleEscape()
            return true
        }
        return false
    }

    @objc func handleSend() {
        // Guard against accidentally hitting Enter to approve a sensitive dialog.
        if currentApprovalId != nil { return }
        let text = inputField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        statusLabel.stringValue = "正在提交指令…"
        client.post(path: "/run", body: ["instruction": text]) { [weak self] ok, msg in
            guard let self else { return }
            if ok {
                self.inputField.stringValue = ""
                self.pollNow()
            } else {
                self.statusLabel.stringValue = "提交失败：\(msg ?? "未知错误")"
            }
        }
    }

    @objc func handleStopClick() { triggerStop() }

    func triggerStop() {
        statusLabel.stringValue = "正在急停…"
        statusDot.layer?.backgroundColor = NSColor.systemRed.cgColor
        client.post(path: "/stop", body: [:]) { [weak self] ok, msg in
            self?.statusLabel.stringValue = ok ? "已发送急停信号" : "急停请求失败：\(msg ?? "")"
            self?.pollNow()
        }
    }

    @objc func handleAllow() {
        guard let id = currentApprovalId else { return }
        client.post(path: "/approve", body: ["id": id, "allow": true]) { [weak self] _, _ in
            self?.pollNow()
        }
    }

    @objc func handleDeny() {
        guard let id = currentApprovalId else { return }
        client.post(path: "/approve", body: ["id": id, "allow": false]) { [weak self] _, _ in
            self?.pollNow()
        }
    }

    func handleEscape() {
        if currentApprovalId != nil {
            handleDeny()
        } else if latest?.phase == "running" {
            triggerStop()
        } else {
            panel.orderOut(nil)
        }
    }

    // MARK: Polling

    func startPolling() {
        pollNow()
        pollTimer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
            self?.pollNow()
        }
    }

    func pollNow() {
        client.fetchStatus { [weak self] snap in
            self?.apply(snap)
        }
    }

    func apply(_ snap: StatusSnapshot?) {
        latest = snap
        guard let s = snap else {
            statusDot.layer?.backgroundColor = NSColor.systemGray.cgColor
            statusLabel.stringValue = "后台服务未连接（请先运行 live-bar/start.sh）"
            badgeLabel.stringValue = "模型 离线 | 桌面 离线"
            approvalBox.isHidden = true
            currentApprovalId = nil
            resizePanelToFit()
            return
        }

        // Status dot & label
        let running = s.phase == "running"
        let hasApproval = s.pendingApproval != nil
        if hasApproval {
            statusDot.layer?.backgroundColor = NSColor.systemOrange.cgColor
        } else if running {
            statusDot.layer?.backgroundColor = NSColor.systemBlue.cgColor
        } else if s.state == "error" {
            statusDot.layer?.backgroundColor = NSColor.systemRed.cgColor
        } else if s.state == "stopped" {
            statusDot.layer?.backgroundColor = NSColor.systemYellow.cgColor
        } else {
            statusDot.layer?.backgroundColor = NSColor.systemGreen.cgColor
        }

        let elapsed = s.elapsedMs.map { String(format: "%.1fs", Double($0) / 1000.0) } ?? ""
        let appPart = s.activeApp.map { " [\($0)]" } ?? ""
        let stepPart = (s.steps ?? 0) > 0 ? " · \(s.steps!)步" : ""
        let detail = s.detail ?? s.state
        if running {
            statusLabel.stringValue = "\(detail)\(appPart)\(stepPart) \(elapsed)"
        } else {
            statusLabel.stringValue = detail
        }

        let modelTxt = (s.modelReady == true) ? "模型✓" : "模型 待就绪"
        let nativeTxt: String
        if s.nativeReady == true {
            nativeTxt = "桌面✓"
        } else if s.nativeSession == "locked" {
            nativeTxt = "锁屏中"
        } else if s.nativeAccessibility == false || s.nativeScreenRecording == false {
            nativeTxt = "待授权"
        } else {
            nativeTxt = "桌面离线"
        }
        badgeLabel.stringValue = "\(modelTxt) | \(nativeTxt)"

        if let c = s.cursor {
            cursorController.apply(c)
        }

        // Approval card
        if let ap = s.pendingApproval {
            if currentApprovalId != ap.id {
                currentApprovalId = ap.id
                approvalTitle.stringValue = "⚠ 安全护栏：\(ap.reason)"
                approvalBody.stringValue = ap.summary
                approvalBox.isHidden = false
                showPanel(focus: false)
            }
        } else if currentApprovalId != nil {
            currentApprovalId = nil
            approvalBox.isHidden = true
        }

        // Answer card
        if let ans = s.lastAnswer, !ans.isEmpty {
            if answerText.string != ans {
                answerText.string = ans
            }
            answerBox.isHidden = false
        } else {
            answerBox.isHidden = true
        }

        // Keep input enabled so user can steer mid-run!
        sendButton.attributedTitle = NSAttributedString(
            string: running ? "改口" : "执行",
            attributes: [.foregroundColor: NSColor.white, .font: NSFont.systemFont(ofSize: 13, weight: .semibold)]
        )

        resizePanelToFit()
    }
}
