// A relay or custom API the service refused to save (src/providers.js ProviderInputError), worded in the interface
// language from its code (issue #442). A code this build does not know keeps the service's English message.
// Windows words the same codes in RelayParts.InputError; test/provider-input-errors.test.js keeps the lists equal.
import Foundation

enum RelayInputError {
    static func text(_ code: String?, _ params: [String: String]?) -> String? {
        let name = params?["name"] ?? ""
        switch code {
        case "name_invalid":
            return String(ui: "The name can use only English letters, digits, “.”, “_” and “-”, up to 48, and must start with a letter or digit.")
        case "name_reserved":
            return String(ui: "“\(name)” is reserved for the hosted model. Pick another name.")
        case "name_too_close":
            let other = params?["other"] ?? ""
            return String(ui: "“\(name)” is too close to the existing “\(other)”. Pick another name.")
        case "fallbacks_not_list":
            return String(ui: "The fallback must be a list of saved names.")
        case "fallback_self":
            return String(ui: "It cannot fall back to itself. Pick another one under “If it fails, use”.")
        case "fallback_unknown":
            return String(ui: "The fallback “\(name)” is not saved here. Pick another one under “If it fails, use”.")
        case "base_url_invalid":
            return String(ui: "Enter the full Base URL, such as https://relay.example.com/v1.")
        case "base_url_scheme":
            return String(ui: "The Base URL must start with http:// or https://.")
        case "needs_url_model":
            return String(ui: "Enter a Base URL and a model to add it.")
        default:
            return nil
        }
    }
}
