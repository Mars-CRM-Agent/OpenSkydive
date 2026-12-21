import AppKit
import Carbon
import Foundation

extension AppDelegate {
    // MARK: Floating Spotlight-Style Panel

    func buildPanel() {
        let width: CGFloat = 680
        let panelRect = NSRect(x: 0, y: 0, width: width, height: 112)
        panel = FloatingPanel(
            contentRect: panelRect,
            styleMask: [.nonactivatingPanel, .borderless],
            backing: .buffered,
            defer: false
        )
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        panel.isMovableByWindowBackground = true

        visualEffect = NSVisualEffectView(frame: panelRect)
        visualEffect.material = .hudWindow
        visualEffect.blendingMode = .behindWindow
        visualEffect.state = .active
        visualEffect.appearance = NSAppearance(named: .darkAqua)
        visualEffect.wantsLayer = true
        visualEffect.layer?.cornerRadius = 18
        visualEffect.layer?.masksToBounds = true
        visualEffect.layer?.borderWidth = 1.0
        visualEffect.layer?.borderColor = NSColor.white.withAlphaComponent(0.16).cgColor

        // Row 1: Icon + Input + Send + Prominent Red Stop
        let topRow = NSStackView()
        topRow.orientation = .horizontal
        topRow.alignment = .centerY
        topRow.spacing = 10

        let icon = NSTextField(labelWithString: "◈")
        icon.font = NSFont.systemFont(ofSize: 20, weight: .semibold)
        icon.textColor = NSColor(calibratedRed: 0.45, green: 0.80, blue: 1.0, alpha: 1.0)
        icon.setContentHuggingPriority(.required, for: .horizontal)

        inputField = CommandTextField(frame: .zero)
        inputField.placeholderString = "输入一句话操控这台 Mac…（回车执行，⌥Space 呼出，⌥Esc 急停）"
        inputField.font = NSFont.systemFont(ofSize: 16, weight: .regular)
        inputField.textColor = .white
        inputField.backgroundColor = .clear
        inputField.isBordered = false
        inputField.focusRingType = .none
        inputField.usesSingleLineMode = true
        inputField.delegate = self
        inputField.onEscape = { [weak self] in self?.handleEscape() }
        inputField.setContentHuggingPriority(.defaultLow, for: .horizontal)

        sendButton = makePillButton(
            title: "执行",
            bg: NSColor(calibratedRed: 0.16, green: 0.52, blue: 0.96, alpha: 0.95),
            fg: .white,
            action: #selector(handleSend)
        )
        sendButton.widthAnchor.constraint(equalToConstant: 60).isActive = true

        stopButton = makePillButton(
            title: "停止",
            bg: NSColor(calibratedRed: 0.90, green: 0.19, blue: 0.22, alpha: 0.98),
            fg: .white,
            action: #selector(handleStopClick)
        )
        stopButton.widthAnchor.constraint(equalToConstant: 68).isActive = true
        stopButton.toolTip = "停止本地操作并取消模型请求 (Option+Esc)"

        topRow.addArrangedSubview(icon)
        topRow.addArrangedSubview(inputField)
        topRow.addArrangedSubview(sendButton)
        topRow.addArrangedSubview(stopButton)
        topRow.heightAnchor.constraint(equalToConstant: 42).isActive = true

        // Row 2: Live Status Strip
        let statusRow = NSStackView()
        statusRow.orientation = .horizontal
        statusRow.alignment = .centerY
        statusRow.spacing = 8

        statusDot = NSView(frame: NSRect(x: 0, y: 0, width: 8, height: 8))
        statusDot.wantsLayer = true
        statusDot.layer?.cornerRadius = 4
        statusDot.layer?.backgroundColor = NSColor.systemYellow.cgColor
        statusDot.translatesAutoresizingMaskIntoConstraints = false
        statusDot.widthAnchor.constraint(equalToConstant: 8).isActive = true
        statusDot.heightAnchor.constraint(equalToConstant: 8).isActive = true

        statusLabel = NSTextField(labelWithString: "正在连接本地服务…")
        statusLabel.font = NSFont.systemFont(ofSize: 12, weight: .regular)
        statusLabel.textColor = NSColor.white.withAlphaComponent(0.82)
        statusLabel.lineBreakMode = .byTruncatingTail
        statusLabel.setContentHuggingPriority(.defaultLow, for: .horizontal)

        badgeLabel = NSTextField(labelWithString: "模型 … | 桌面 …")
        badgeLabel.font = NSFont.monospacedSystemFont(ofSize: 11, weight: .medium)
        badgeLabel.textColor = NSColor.white.withAlphaComponent(0.62)
        badgeLabel.setContentHuggingPriority(.required, for: .horizontal)

        cursorToggleButton = NSButton(title: "光标✓", target: self, action: #selector(toggleCursor))
        cursorToggleButton.isBordered = false
        cursorToggleButton.wantsLayer = true
        cursorToggleButton.layer?.cornerRadius = 7
        cursorToggleButton.layer?.backgroundColor = NSColor(calibratedRed: 0.14, green: 0.62, blue: 1.0, alpha: 0.28).cgColor
        cursorToggleButton.attributedTitle = NSAttributedString(
            string: "光标✓",
            attributes: [
                .foregroundColor: NSColor(calibratedRed: 0.55, green: 0.85, blue: 1.0, alpha: 1.0),
                .font: NSFont.systemFont(ofSize: 10.5, weight: .semibold),
            ]
        )
        cursorToggleButton.widthAnchor.constraint(equalToConstant: 48).isActive = true
        cursorToggleButton.heightAnchor.constraint(equalToConstant: 19).isActive = true
        cursorToggleButton.toolTip = "切换 AI 虚拟光标覆盖层（点击穿透，不影响真实鼠标）"

        statusRow.addArrangedSubview(statusDot)
        statusRow.addArrangedSubview(statusLabel)
        statusRow.addArrangedSubview(cursorToggleButton)
        statusRow.addArrangedSubview(badgeLabel)

        // Row 3: Inline Approval Card (hidden unless safety.mjs asks for confirmation)
        approvalBox = NSView()
        approvalBox.wantsLayer = true
        approvalBox.layer?.cornerRadius = 12
        approvalBox.layer?.backgroundColor = NSColor(calibratedRed: 0.95, green: 0.56, blue: 0.12, alpha: 0.18).cgColor
        approvalBox.layer?.borderWidth = 1.0
        approvalBox.layer?.borderColor = NSColor(calibratedRed: 1.0, green: 0.65, blue: 0.20, alpha: 0.55).cgColor
        approvalBox.isHidden = true

        approvalTitle = NSTextField(labelWithString: "安全护栏：需要你的确认")
        approvalTitle.font = NSFont.systemFont(ofSize: 13, weight: .semibold)
        approvalTitle.textColor = NSColor(calibratedRed: 1.0, green: 0.80, blue: 0.42, alpha: 1.0)

        approvalBody = NSTextField(wrappingLabelWithString: "")
        approvalBody.font = NSFont.systemFont(ofSize: 12, weight: .regular)
        approvalBody.textColor = .white

        denyButton = makePillButton(
            title: "拒绝 (Esc)",
            bg: NSColor.white.withAlphaComponent(0.16),
            fg: .white,
            action: #selector(handleDeny)
        )
        allowButton = makePillButton(
            title: "允许一次",
            bg: NSColor(calibratedRed: 0.18, green: 0.68, blue: 0.36, alpha: 0.95),
            fg: .white,
            action: #selector(handleAllow)
        )

        let btnRow = NSStackView(views: [NSView(), denyButton, allowButton])
        btnRow.orientation = .horizontal
        btnRow.spacing = 8

        let appStack = NSStackView(views: [approvalTitle, approvalBody, btnRow])
        appStack.orientation = .vertical
        appStack.alignment = .leading
        appStack.spacing = 6
        appStack.translatesAutoresizingMaskIntoConstraints = false
        btnRow.widthAnchor.constraint(equalTo: appStack.widthAnchor).isActive = true
        approvalBox.addSubview(appStack)
        NSLayoutConstraint.activate([
            appStack.leadingAnchor.constraint(equalTo: approvalBox.leadingAnchor, constant: 12),
            appStack.trailingAnchor.constraint(equalTo: approvalBox.trailingAnchor, constant: -12),
            appStack.topAnchor.constraint(equalTo: approvalBox.topAnchor, constant: 10),
            appStack.bottomAnchor.constraint(equalTo: approvalBox.bottomAnchor, constant: -10),
        ])

        // Row 4: Answer card (hidden when empty)
        answerBox = NSScrollView()
        answerBox.hasVerticalScroller = true
        answerBox.drawsBackground = true
        answerBox.backgroundColor = NSColor.white.withAlphaComponent(0.06)
        answerBox.wantsLayer = true
        answerBox.layer?.cornerRadius = 10
        answerBox.isHidden = true
        answerBox.heightAnchor.constraint(equalToConstant: 72).isActive = true

        answerText = NSTextView()
        answerText.isEditable = false
        answerText.isSelectable = true
        answerText.drawsBackground = false
        answerText.textColor = NSColor.white.withAlphaComponent(0.94)
        answerText.font = NSFont.systemFont(ofSize: 12.5, weight: .regular)
        answerText.textContainerInset = NSSize(width: 8, height: 6)
        answerBox.documentView = answerText

        rootStack = NSStackView(views: [topRow, statusRow, approvalBox, answerBox])
        rootStack.orientation = .vertical
        rootStack.alignment = .width
        rootStack.spacing = 8
        rootStack.translatesAutoresizingMaskIntoConstraints = false

        visualEffect.addSubview(rootStack)
        NSLayoutConstraint.activate([
            rootStack.leadingAnchor.constraint(equalTo: visualEffect.leadingAnchor, constant: 16),
            rootStack.trailingAnchor.constraint(equalTo: visualEffect.trailingAnchor, constant: -16),
            rootStack.topAnchor.constraint(equalTo: visualEffect.topAnchor, constant: 12),
            rootStack.bottomAnchor.constraint(equalTo: visualEffect.bottomAnchor, constant: -12),
        ])

        panel.contentView = visualEffect
        positionPanelTopCenter()
    }

    func makePillButton(title: String, bg: NSColor, fg: NSColor, action: Selector) -> NSButton {
        let b = NSButton(title: title, target: self, action: action)
        b.isBordered = false
        b.wantsLayer = true
        b.layer?.cornerRadius = 10
        b.layer?.backgroundColor = bg.cgColor
        b.font = NSFont.systemFont(ofSize: 13, weight: .semibold)
        b.contentTintColor = fg
        let attrs: [NSAttributedString.Key: Any] = [
            .foregroundColor: fg,
            .font: NSFont.systemFont(ofSize: 13, weight: .semibold),
        ]
        b.attributedTitle = NSAttributedString(string: title, attributes: attrs)
        b.heightAnchor.constraint(equalToConstant: 32).isActive = true
        return b
    }

    func positionPanelTopCenter() {
        let screen = NSScreen.main ?? NSScreen.screens.first
        let frame = screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let w: CGFloat = 680
        let h = panel.frame.height
        let x = frame.midX - w / 2
        let y = frame.maxY - h - 120
        panel.setFrameOrigin(NSPoint(x: x, y: y))
    }

    func resizePanelToFit() {
        visualEffect.layoutSubtreeIfNeeded()
        let fitting = rootStack.fittingSize
        let newH = max(92, fitting.height + 24)
        let cur = panel.frame
        if abs(cur.height - newH) < 1 { return }
        let topY = cur.maxY
        panel.setFrame(NSRect(x: cur.origin.x, y: topY - newH, width: 680, height: newH), display: true, animate: false)
    }

    // MARK: Global Hotkeys

}
