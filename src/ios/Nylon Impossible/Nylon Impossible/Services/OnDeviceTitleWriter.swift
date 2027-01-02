//
//  OnDeviceTitleWriter.swift
//  Nylon Impossible
//
//  `LinkTitleWriting` on Apple's on-device model (Foundation Models). Free,
//  and nothing leaves the device. Where the model isn't there (an older
//  device, a Mac before macOS 26, Apple Intelligence off, still downloading)
//  it reports itself unavailable and `LinkTitleService` does nothing.
//

import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

struct OnDeviceTitleWriter: LinkTitleWriting {
    /// What the model is told before every request.
    static let instructions = """
        You write the title of a todo that saves a link. Given text from the link, write one short \
        line that says what the link is about, in at most \(LinkTitleService.shortTitle) characters. \
        Use sentence case: capitalise only the first word and proper nouns. No quotes, emoji, \
        hashtags or closing full stop. Reply with the title only. If the text is a sign-in page, a \
        cookie notice or an error, or says nothing about the link, reply NONE.
        """

    var isAvailable: Bool {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, macOS 26.0, *) {
            return SystemLanguageModel.default.isAvailable
        }
        #endif
        return false
    }

    func shorten(_ title: String) async -> String? {
        await respond(to: "Text: \(title)")
    }

    func title(for page: PageText) async -> String? {
        // The model's context is small: the page's title and its opening
        // text say what it is.
        await respond(to: "Page title: \(page.title)\nPage text: \(page.text.prefix(2_500))")
    }

    private func respond(to prompt: String) async -> String? {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, macOS 26.0, *) {
            let session = LanguageModelSession(instructions: Self.instructions)
            do {
                return try await session.respond(
                    to: prompt,
                    options: GenerationOptions(temperature: 0.2)
                ).content
            } catch {
                // Guardrails, a context that overflowed, the model busy:
                // nothing is shown, and the title stays.
                return nil
            }
        }
        #endif
        return nil
    }
}
