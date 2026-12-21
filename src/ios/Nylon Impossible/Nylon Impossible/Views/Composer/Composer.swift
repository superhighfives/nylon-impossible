//
//  Composer.swift
//  Nylon Impossible
//
//  The one floating element: a Liquid Glass pill that rides the keyboard.
//  "Add to Today…" targets the list in view. While it's focused a chip row
//  offers the other lists and shows the typed date as "Due Fri ×"; × keeps
//  the words in the title. Return adds and keeps focus for the next one; a
//  pasted list adds a todo per line.
//
//  The share extension uses this same composer, floating at the foot of its
//  sheet: `placeholder` shows a shared link's stand-in title, and
//  `allowsEmptySubmit` lets it be sent as-is.
//
//  In the Mac's menu bar popover the same composer is a quiet "+ Add" row
//  (`style: .inline`): no glass, and, for now, no chips at all
//  (`offersChips: false`), so what's typed goes to Today as typed.
//

import SwiftUI

struct Composer: View {
    enum Style { case floating, inline }

    @Binding var text: String
    /// Every list, in display order, for the target chips.
    let lists: [TodoListModel]
    /// The list in view — the default target.
    let currentListId: String?
    /// A chip the user picked over the default; reset when the page changes.
    @Binding var chosenListId: String?
    /// Raised to focus the field without a tap (the "New todo" quick action).
    @Binding var focusRequested: Bool
    /// Add what's typed to `listId`; `parseDates` is false once × was tapped.
    let onSubmit: (_ listId: String?, _ parseDates: Bool) -> Void
    var style: Style = .floating
    /// Told when the field gains or loses focus.
    var onFocusChange: ((Bool) -> Void)?
    /// Replaces "Add to Today…" — the share sheet shows the title a shared
    /// link will get if nothing is typed.
    var placeholder: String?
    /// Send with nothing typed (the share sheet, where the placeholder is
    /// what's saved). The send button then shows from the start.
    var allowsEmptySubmit = false
    /// Esc, after the field lets go: quick add closes its popover with it.
    var onEscape: (() -> Void)?
    /// The Mac menu bar's popover: the chips show once you type (not on
    /// focus), ⇥ and ⇧⇥ step through them, and ↓ leaves the field for the
    /// list below (`onDown`).
    var menuBarKeys = false
    var onDown: (() -> Void)?
    /// False in the Mac's menu bar, for now: no list chips and no "Due Fri ×",
    /// ⇥ picks nothing, and Return sends the text without parsing a date.
    var offersChips = true

    @State private var keepWords = false
    /// The grabber's drag so far, down positive; the card follows it
    /// (`HandlePull`). Gesture state, so it settles back to 0 however the
    /// drag stops: released, cancelled by the system, or the grabber removed.
    @GestureState(reset: { _, transaction in transaction.animation = Theme.Motion.easeOutStrong() })
    private var pull: CGFloat = 0
    /// The text size the field was last built at (see `field`). It follows
    /// `dynamicTypeSize` while the field doesn't have focus, so a focused
    /// field keeps the size it gained focus at.
    @State private var fieldSize: DynamicTypeSize?
    @FocusState private var isFocused: Bool
    #if os(iOS)
    /// Reaches the field's text view, to clear it after send (`send`).
    @State private var fieldReach = FieldReach()
    #endif
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var targetId: String? { chosenListId ?? currentListId }

    /// "Add to today…", "Add to Groceries…": the target inside a sentence.
    private var targetName: String {
        lists.first { $0.id == targetId }?.nameInSentence ?? SystemListKind.today.nameInSentence
    }

    private var hasDraft: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// The first date typed among the lines, unless × kept the words. Each
    /// line is parsed when it's added, so a pasted list whose third line ends
    /// "friday" still shows the chip — and × keeps the words on every line.
    private var typedDue: Date? {
        guard offersChips, !keepWords, hasDraft else { return nil }
        return text.split(whereSeparator: \.isNewline).lazy
            .compactMap { TodoDateParser.parse(String($0)).dueDay }
            .first
    }

    private var showsChips: Bool {
        Self.showsChips(offersChips: offersChips, menuBarKeys: menuBarKeys, isFocused: isFocused, hasDraft: hasDraft)
    }

    /// Whether the chip row is under the field.
    static func showsChips(offersChips: Bool, menuBarKeys: Bool, isFocused: Bool, hasDraft: Bool) -> Bool {
        guard offersChips else { return false }
        return menuBarKeys ? hasDraft : (isFocused || hasDraft)
    }

    /// The grabber only shows while the keyboard is up, and not in the share
    /// sheet, which has no keyboard to hand back.
    private var showsHandle: Bool { isFocused && placeholder == nil }

    private var canSubmit: Bool { hasDraft || allowsEmptySubmit }

    var body: some View {
        Group {
            switch style {
            case .floating: floating
            case .inline: inline
            }
        }
        // The field grows and the chips push it up: movement, so none of it
        // animates under Reduce Motion.
        .animation(Theme.Motion.moving(Theme.Motion.fast, reduceMotion: reduceMotion), value: showsChips)
        .animation(Theme.Motion.moving(Theme.Motion.fast, reduceMotion: reduceMotion), value: hasDraft)
        .animation(Theme.Motion.moving(Theme.Motion.fast, reduceMotion: reduceMotion), value: showsHandle)
        .animation(Theme.Motion.moving(Theme.Motion.fast, reduceMotion: reduceMotion), value: typedDue)
        .onChange(of: text) { _, newValue in
            if newValue.isEmpty { keepWords = false }
        }
        .onChange(of: isFocused) { _, focused in
            // Catch up with a size change made while it had focus.
            if !focused { fieldSize = dynamicTypeSize }
            onFocusChange?(focused)
        }
        .onChange(of: dynamicTypeSize) { _, size in
            if !isFocused { fieldSize = size }
        }
        .onAppear {
            fieldSize = dynamicTypeSize
            takeFocusIfRequested()
        }
        .onChange(of: focusRequested) { takeFocusIfRequested() }
    }

    private var field: some View {
        TextField("New todo", text: $text, prompt: prompt, axis: .vertical)
            // No bezel on the Mac either: the row and the pill are the field.
            .textFieldStyle(.plain)
            .textStyle(style == .inline ? Theme.Fonts.Role.bodyWide : Theme.Fonts.Role.body)
            .foregroundStyle(Theme.Colors.ink)
            .lineLimit(1...4)
            // A vertical field keeps the height it grew to when the text
            // size goes up and back down, which pushed the rows under it
            // 33pt down. A fresh field per size measures afresh; the
            // draft is in `text`. A focused field isn't rebuilt until it
            // lets go: rebuilding drops the focus and the keyboard, and the
            // page re-lays out under them, so the audit's Dynamic Type pass
            // saw text behind the focused composer that didn't grow (#763).
            .id(isFocused ? fieldSize ?? dynamicTypeSize : dynamicTypeSize)
            .focused($isFocused)
            .submitLabel(.return)
            .onChange(of: text, handleReturn)
            #if os(macOS)
            // On the Mac a vertical field's Return fires onSubmit instead of
            // inserting a newline, so handleReturn never sees it. iOS keeps
            // only handleReturn, so a hardware-keyboard Return can't submit
            // twice.
            .onSubmit(submit)
            #endif
            .onKeyPress(.escape) {
                isFocused = false
                onEscape?()
                return .handled
            }
            .onKeyPress(keys: [.tab], phases: .down) { press in
                guard menuBarKeys, offersChips, hasDraft, !lists.isEmpty else { return .ignored }
                let at = lists.firstIndex { $0.id == targetId } ?? 0
                let step = press.modifiers.contains(.shift) ? -1 : 1
                let next = lists[(at + step + lists.count) % lists.count]
                chosenListId = next.id == currentListId ? nil : next.id
                return .handled
            }
            .onKeyPress(.downArrow) {
                guard let onDown, !text.contains("\n") else { return .ignored }
                onDown()
                return .handled
            }
            .accessibilityLabel("New todo")
            #if os(iOS)
            .background(FieldReach.Anchor(reach: fieldReach))
            #endif
    }

    /// A grabber that hands the keyboard back: drag it down or tap it. The
    /// list's interactive dismiss needs something to drag, and a short list
    /// has none. Held, it moves the card a little and taps once a release would hide (#985).
    private var handle: some View {
        Capsule()
            .fill(Theme.Colors.inkMuted.opacity(pull == 0 ? 0.5 : 1))
            .frame(width: 36, height: 5)
            .frame(maxWidth: .infinity, minHeight: 24)
            .contentShape(Rectangle())
            .gesture(
                // Global: the card moving under the finger mustn't feed back.
                DragGesture(minimumDistance: 6, coordinateSpace: .global)
                    .updating($pull) { drag, pull, _ in pull = drag.translation.height }
                    .onEnded { drag in
                        if HandlePull.hidesKeyboard(drag.translation.height) { isFocused = false }
                    }
            )
            .onTapGesture { isFocused = false }
            .sensoryFeedback(.impact(weight: .light), trigger: HandlePull.hidesKeyboard(pull)) { _, armed in armed }
            .accessibilityElement()
            .accessibilityLabel("Hide keyboard")
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { isFocused = false }
    }

    private var floating: some View {
        VStack(alignment: .leading, spacing: 0) {
            if showsHandle {
                handle
                    .transition(.opacity)
            }
            if showsChips {
                chips
                    .padding(.horizontal, 10)
                    .transition(.opacity)
            }
            HStack(alignment: .bottom, spacing: 0) {
                field
                    .padding(.horizontal, 18)
                    .padding(.vertical, 14)

                if canSubmit {
                    Button(action: send) {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 17, weight: .bold))
                            .foregroundStyle(Theme.Colors.brandInk)
                            .frame(width: 36, height: 36)
                            .background(Theme.Colors.brand, in: Circle())
                            .frame(width: Theme.Space.rowMinHeight, height: Theme.Space.rowMinHeight)
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .padding(.trailing, Theme.Space.s1)
                    .padding(.bottom, Theme.Space.s1)
                    .transition(.opacity.combined(with: .scale(scale: reduceMotion ? 1 : 0.8)))
                    .accessibilityLabel("Add todo")
                }
            }
        }
        .nylonGlass(cornerRadius: Theme.Phone.composerRadius)
        .overlay(
            RoundedRectangle(cornerRadius: Theme.Phone.composerRadius, style: .continuous)
                .strokeBorder(Theme.Colors.hairline.opacity(0.6), lineWidth: 0.5)
        )
        .contentShape(RoundedRectangle(cornerRadius: Theme.Phone.composerRadius))
        .onTapGesture { isFocused = true }
        .offset(y: HandlePull.offset(pull))
        // The settle back animates (`pull`'s reset), except with Reduce Motion.
        .transaction(value: pull) { if reduceMotion { $0.animation = nil } }
        .padding(.horizontal, Theme.Space.s3)
        .padding(.bottom, Theme.Space.s2)
    }

    /// "+ Add": the field's own placeholder is the row, so tapping it
    /// focuses in place.
    private var inline: some View {
        VStack(alignment: .leading, spacing: 0) {
            // "Add" starts where the titles of the popover's rows do.
            HStack(alignment: .center, spacing: Theme.Space.s4) {
                // A button, not a hidden glyph: the audit flags drawn content
                // no element covers, and Voice Control can't reach it. It
                // does what tapping the row does.
                Button { isFocused = true } label: {
                    Image(systemName: Theme.Icon.add)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Colors.inkMuted)
                        .frame(width: Theme.Phone.checkbox)
                }
                .buttonStyle(.plain)
                // Not "New todo", the field's own label: two elements with
                // one label leave the audit unable to name either.
                .accessibilityLabel("Add")
                field
            }
            .padding(.vertical, Theme.Space.s3)
            .frame(minHeight: Theme.Space.rowMinHeight)
            .contentShape(Rectangle())
            .onTapGesture { isFocused = true }
            if showsChips {
                chips
                    .padding(.bottom, Theme.Space.s1)
                    .transition(.opacity)
            }
        }
    }

    private var prompt: Text {
        if style == .inline, !isFocused {
            return Text("Add").foregroundStyle(Theme.Colors.inkMuted)
        }
        // Muted, not subtle: the placeholder is the composer's only label
        // and sits on glass over whatever scrolls under it, where the
        // subtle grey dropped under 4.5:1.
        if let placeholder {
            return Text(placeholder).foregroundStyle(Theme.Colors.inkMuted)
        }
        return Text("Add to \(targetName)…").foregroundStyle(Theme.Colors.inkMuted)
    }

    /// One scrolling row; at accessibility text sizes they wrap instead, so
    /// no chip is ever cut off at the edge of the field.
    @ViewBuilder
    private var chips: some View {
        if dynamicTypeSize.isAccessibilitySize {
            FlowLayout(spacing: 6, lineSpacing: 0) { chipItems }
                .padding(.top, Theme.Space.s1)
        } else {
            ScrollViewReader { proxy in
                ScrollView(.horizontal) {
                    HStack(spacing: 6) { chipItems }
                }
                .scrollIndicators(.hidden)
                // The selected list can sit past the edge; bring it into view
                // when the row appears and when the target changes.
                .onAppear { scrollToTarget(proxy) }
                .onChange(of: targetId) { scrollToTarget(proxy) }
            }
            .padding(.top, Theme.Space.s1)
        }
    }

    @ViewBuilder
    private var chipItems: some View {
        // The typed date leads, so it's never scrolled out of sight behind a
        // long run of lists.
        if let due = typedDue {
            dueChip(due)
        }
        ForEach(lists) { list in
            ChipButton(text: list.name, isOn: list.id == targetId, strong: true) {
                chosenListId = list.id == currentListId ? nil : list.id
            }
            .accessibilityLabel("Add to \(list.nameInSentence)")
            .id(list.id)
        }
    }

    private func scrollToTarget(_ proxy: ScrollViewProxy) {
        guard let targetId else { return }
        withAnimation(Theme.Motion.moving(Theme.Motion.fast, reduceMotion: reduceMotion)) {
            proxy.scrollTo(targetId, anchor: .center)
        }
    }

    private func dueChip(_ due: Date) -> some View {
        HStack(spacing: 6) {
            Image(systemName: Theme.Icon.due)
                .imageScale(.small)
                .accessibilityHidden(true)
            Text(DueLabel.chip(for: due))
            Button {
                keepWords = true
            } label: {
                Image(systemName: Theme.Icon.close)
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Theme.Colors.inkMuted)
                    .frame(width: Theme.Space.rowMinHeight, height: Theme.Space.rowMinHeight)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            // A 44pt target that lays out as the old 36 × 32, so the chip
            // keeps its size and the × its place.
            .padding(.vertical, -6)
            .padding(.trailing, -8)
            .accessibilityLabel("Don’t treat as a date")
        }
        .textStyle(Theme.Fonts.Role.chip)
        .foregroundStyle(Theme.Colors.ink)
        .padding(.leading, Theme.Space.s3)
        .frame(minHeight: 32)
        .background(Theme.Colors.fill, in: RoundedRectangle(cornerRadius: Theme.Radius.chip, style: .continuous))
        .frame(minHeight: Theme.Space.rowMinHeight)
        .transition(.opacity)
    }

    /// A vertical TextField's Return inserts a newline rather than submitting,
    /// so a single typed "\n" at the end is Return. A paste arrives as a larger
    /// change and stays in the field, a todo per line, until it's sent.
    private func handleReturn(_ oldValue: String, _ newValue: String) {
        guard newValue.hasSuffix("\n"), newValue.count == oldValue.count + 1 else { return }
        text = String(newValue.dropLast())
        submit()
    }

    private func submit() {
        guard canSubmit else { return }
        onSubmit(targetId, offersChips && !keepWords)
        keepWords = false
        // Keep focus for rapid entry.
        isFocused = true
    }

    /// The send button. After dictation (or any keyboard that composes,
    /// like Japanese) the field ignores the change that clears the draft,
    /// and the sent words stayed in it (#973). Writing the draft again
    /// through SwiftUI raced on CI (#974), so the field's text view is
    /// cleared directly. Return doesn't need this: its own key is the
    /// change the field ignores, and the clear then lands.
    private func send() {
        submit()
        #if os(iOS)
        fieldReach.clearIfStale(draft: text)
        // And after SwiftUI's own update, should that put the words back.
        DispatchQueue.main.async { [fieldReach, $text] in
            fieldReach.clearIfStale(draft: $text.wrappedValue)
        }
        #endif
    }

    private func takeFocusIfRequested() {
        guard focusRequested else { return }
        focusRequested = false
        Task { isFocused = true }
    }
}

#if os(iOS)
/// The composer's text view, for the one thing SwiftUI won't do after
/// dictation: show the cleared draft (#973). An empty view behind the field
/// gives a way into its window; the field is the text view there that has
/// focus. A window, not `UIApplication`, so it works in the share extension.
@MainActor
final class FieldReach {
    fileprivate weak var anchor: UIView?

    /// Empties the focused text view when the draft is empty but the view
    /// still shows text. Changing `text` directly tells nobody, so the
    /// draft stays as it is.
    func clearIfStale(draft: String) {
        guard draft.isEmpty, let view = focusedTextView(), view.hasText,
              view.markedTextRange == nil else { return }
        view.text = ""
    }

    private func focusedTextView() -> UITextView? {
        guard let window = anchor?.window else { return nil }
        return Self.focusedTextView(in: window)
    }

    private static func focusedTextView(in view: UIView) -> UITextView? {
        if let field = view as? UITextView, field.isFirstResponder { return field }
        return view.subviews.lazy.compactMap { focusedTextView(in: $0) }.first
    }

    struct Anchor: UIViewRepresentable {
        let reach: FieldReach

        func makeUIView(context: Context) -> UIView {
            let view = UIView()
            view.isUserInteractionEnabled = false
            view.isAccessibilityElement = false
            reach.anchor = view
            return view
        }

        func updateUIView(_ view: UIView, context: Context) {
            reach.anchor = view
        }
    }
}
#endif
