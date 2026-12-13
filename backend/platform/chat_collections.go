package platform

import (
	"fmt"
	"regexp"
	"strings"
	"unicode"
)

type chatCollectionState struct {
	mode    string
	phrases []string
}

var chatProjectStates = []chatCollectionState{
	{"active", []string{"active", "ongoing", "on going", "underway", "under way", "running", "in progress", "going on", "chal rahe", "chal rahi", "चल रहे", "चल रही"}},
	{"on_hold", []string{"on hold", "paused", "suspended"}},
	{"completed", []string{"completed", "complete", "finished", "done"}},
	{"archived", []string{"archived", "in archive"}},
}

var chatTaskStates = []chatCollectionState{
	{"pending", []string{
		"pending", "open", "unfinished", "unresolved", "incomplete", "remain unfinished", "left", "left to do",
		"baaki", "baki", "poore nahi hue", "pure nahi hue", "poora nahi hua", "complete nahi hue",
		"बाकी", "पूरे नहीं हुए", "पूरा नहीं हुआ",
	}},
	{"in_progress", []string{"in progress", "ongoing", "on going", "currently underway", "underway", "being worked on"}},
	{"overdue", []string{
		"overdue", "past due", "late", "with missed deadlines", "deadline nikal chuki", "deadline nikal gayi",
		"ki deadline nikal chuki", "ki deadline nikal gayi", "की डेडलाइन निकल चुकी", "की डेडलाइन निकल गई",
	}},
	{"blocked", []string{"blocked", "stuck", "with blockers"}},
	{"review", []string{"in review", "awaiting review", "waiting for review", "pending review"}},
	{"done", []string{"completed", "complete", "finished", "done"}},
	{"deadlines", []string{"with deadlines", "with due dates", "with a deadline", "with a due date"}},
	{"today", []string{"due today", "due aaj"}},
	{"next_week", []string{"due next week", "due the following week", "due this coming week"}},
}

var chatExpenseStates = []chatCollectionState{
	{"finance_pending", []string{"awaiting approval", "waiting for approval", "pending approval", "needing approval", "need approval", "pending", "submitted"}},
}

type chatCollection struct {
	nouns  []string
	base   string
	states []chatCollectionState
}

var chatCollections = []chatCollection{
	{[]string{"projects", "project", "प्रोजेक्ट", "परियोजनाएं"}, "project_list", chatProjectStates},
	{[]string{"tasks", "task", "work items", "work item", "pieces of work", "jobs", "job", "assignments", "assignment", "kaam", "kaamon", "काम", "कामों"}, "task_counts", chatTaskStates},
	{[]string{"expenses", "expense", "expense claims", "expense claim"}, "finance", chatExpenseStates},
	{[]string{"budgets", "budget"}, "budgets", nil},
	{[]string{"goals", "goal", "tracked goals"}, "goals", nil},
	{[]string{"open work requests", "open work request", "open requests", "open request"}, "requests", nil},
	{[]string{"channels and groups", "channels", "channel"}, "connect", nil},
	{[]string{"unread inbox updates", "unread inbox items", "unread inbox notifications"}, "inbox", nil},
}

var chatHinglishQuestion = regexp.MustCompile(` (?:kaun(?:[ -]?se|[ -]?si|[ -]?sa)?|kon(?:[ -]?se|[ -]?si|[ -]?sa)?|kaun kaun se|batao|batado|dikhao|unki list do|कौन से|कौन सी|बताओ|बता दो|उनकी सूची दिखाओ)(?: (?:hai|hain|he|है|हैं))?$`)

// The phrases are anchored to the question and the name is later resolved
// against owners of readable tasks in the requested scope.
var chatNamedOwnerPossessive = regexp.MustCompile(`^(.+?) (?:ke|ki|ka) (.+)$`)
var chatNamedOwnerEnglish = regexp.MustCompile(`^((?:which|what|show me|show|list|how many) .+?) (?:assigned to|owned by|belong to) (.+)$`)
var chatNamedOwnerOwns = regexp.MustCompile(`^((?:which|what|how many) .+?) does (.+?) own$`)
var chatNamedOwnerWorkingEnglish = regexp.MustCompile(`^((?:which|what|how many)(?: .+?)?) (?:is|are) (.+?) (?:(actively|currently) )?(?:doing|working on)(?: (.+))?$`)
var chatNamedOwnerWorkingOnFirst = regexp.MustCompile(`^on ((?:which|what|how many) .+?) (?:(?:is|are) (.+?)|(.+?) (?:is|are)) (?:(actively|currently) )?working(?: (.+))?$`)
var chatNamedOwnerWorkingTopic = regexp.MustCompile(`^(@?[^@,:]+?)[,:]? ((?:which|what|how many)(?: .+?)?) (?:(?:is|are) (?:she|he|they)|(?:she|he|they) (?:is|are)|(?:she|he)['’]s|they['’]re) (?:(actively|currently) )?(?:doing|working on)(?: (.+))?$`)
var chatNamedOwnerWorkingHinglish = regexp.MustCompile(`^(.+?) (kaun se|kaunse|kon se|konse|kaun sa|kaunsa|konsa|kitne|kitni|kya|kis)(?: (.+?))? (?:par kaam )?kar (?:raha|rahi|rahe) (?:hai|hain|he)$`)
var chatNamedOwnerMentionTasks = regexp.MustCompile(`^(?:(?:which|what|show me|show|list|how many) )?(?:(?:is|are) )?(@[^@]+?) ((?:tasks?|jobs?|work items?|kaam)(?: .*)?)$`)

func chatNamedOwnerIntent(question string) (mode, reference string) {
	if match := chatNamedOwnerPossessive.FindStringSubmatch(question); match != nil {
		taskQuestion := match[2]
		_, _, isQuestion := chatCollectionSubject(match[2], false)
		if !isQuestion {
			taskQuestion = "which " + taskQuestion
		}
		return chatMatchOwnerTasks(match[1], taskQuestion, "task_counts")
	}
	for _, pattern := range []*regexp.Regexp{chatNamedOwnerEnglish, chatNamedOwnerOwns} {
		if match := pattern.FindStringSubmatch(question); match != nil {
			return chatMatchOwnerTasks(match[2], match[1], "task_counts")
		}
	}
	if match := chatNamedOwnerWorkingEnglish.FindStringSubmatch(question); match != nil {
		return chatMatchWorkingOwner(match[2], match[1], match[3], match[4])
	}
	if match := chatNamedOwnerWorkingOnFirst.FindStringSubmatch(question); match != nil {
		name := match[2]
		if name == "" {
			name = match[3]
		}
		return chatMatchWorkingOwner(name, match[1], match[4], match[5])
	}
	if match := chatNamedOwnerWorkingTopic.FindStringSubmatch(question); match != nil {
		return chatMatchWorkingOwner(match[1], match[2], match[3], match[4])
	}
	if match := chatNamedOwnerWorkingHinglish.FindStringSubmatch(question); match != nil {
		subject := match[3]
		if subject == "" {
			subject = "tasks"
		}
		if mode, ref := chatMatchOwnerTasks(match[1], "which "+subject, "pending"); mode != "" {
			return mode, ref
		}
		return "clarify", ""
	}
	if match := chatNamedOwnerMentionTasks.FindStringSubmatch(question); match != nil {
		name := strings.TrimSuffix(strings.TrimSuffix(match[1], "'s"), "’s")
		if mode, ref := chatMatchOwnerTasks(name, "which "+match[2], "task_counts"); mode != "" {
			return mode, ref
		}
		return "clarify", ""
	}
	return "", ""
}

func chatMatchWorkingOwner(name, question, activity, suffix string) (string, string) {
	if suffix != "" {
		return "clarify", ""
	}
	if in(question, "which", "what") {
		question = "which tasks"
	}
	selection := "pending"
	if activity != "" {
		selection = "in_progress"
	}
	if mode, ref := chatMatchOwnerTasks(name, question, selection); mode != "" {
		return mode, ref
	}
	return "clarify", ""
}

func chatMatchOwnerTasks(name, question, defaultSelection string) (string, string) {
	name = strings.Trim(name, " :\"'")
	label := strings.TrimPrefix(name, "@")
	if label == "" || len([]rune(label)) > 120 || len(strings.Fields(label)) > 6 ||
		strings.IndexFunc(label, func(r rune) bool {
			return !unicode.IsLetter(r) && !unicode.IsMark(r) && !strings.ContainsRune(" .'-’", r)
		}) >= 0 {
		return "", ""
	}
	quantity, subject, ok := chatCollectionSubject(question, false)
	if !ok {
		return "", ""
	}
	if !quantity {
		question = "how many " + subject
	}
	selection, _ := chatCollectionIntent(question, false)
	if selection == "task_counts" {
		selection = defaultSelection
	}
	if !in(selection, "task_counts", "pending", "overdue", "in_progress", "blocked", "review", "done", "deadlines", "next_week", "project_today") ||
		(defaultSelection == "in_progress" && selection != "in_progress") {
		return "", ""
	}
	return "owner_tasks:" + selection, name
}

// Separate the question form from the record type and status. Every remaining
// word has to match an allowed noun or status so filters cannot disappear.
func chatCollectionIntent(question string, workspace bool) (mode, reference string) {
	quantity, subject, ok := chatCollectionSubject(question, workspace)
	if !ok {
		return "", ""
	}
	personal := false
	if tail, ok := strings.CutPrefix(subject, "my "); ok {
		personal, subject = true, tail
	}
	for _, family := range chatCollections {
		for _, noun := range family.nouns {
			state, found := chatCollectionStateFor(subject, noun, family.states)
			if !found {
				continue
			}
			switch family.base {
			case "project_list":
				if !workspace || personal {
					return "", ""
				}
				if quantity {
					return "project_count", state
				}
				return "project_list", state
			case "task_counts":
				if personal {
					switch state {
					case "", "pending":
						return "my_pending", ""
					case "overdue":
						return "my_overdue", ""
					case "review":
						return "my_reviews", ""
					case "today":
						return "my_today", ""
					default:
						return "", ""
					}
				}
				if state != "" {
					if state == "today" && !workspace {
						return "project_today", ""
					}
					return state, ""
				}
				if quantity {
					return family.base, ""
				}
				return "", ""
			case "finance":
				if !workspace {
					return "", ""
				}
				if personal {
					if state == "" {
						return "finance_mine", ""
					}
					return "", ""
				}
				if state != "" {
					return state, ""
				}
			default:
				if !workspace || personal {
					return "", ""
				}
			}
			return family.base, ""
		}
	}
	return "", ""
}

func chatCollectionSubject(question string, workspace bool) (quantity bool, subject string, ok bool) {
	wording := strings.ReplaceAll(question, "’", "'")
	hadHinglishQuestion := chatHinglishQuestion.MatchString(wording)
	wording = chatHinglishQuestion.ReplaceAllString(wording, "")
	for _, lead := range []string{"please ", "could you ", "can you ", "tell me ", "i want to see ", "i'd like to see "} {
		wording = strings.TrimPrefix(wording, lead)
	}
	for _, lead := range []string{"abhi tak ", "ab tak ", "अभी तक ", "अब तक "} {
		wording = strings.TrimPrefix(wording, lead)
	}
	personal := false
	for _, lead := range []string{"mere ", "meri ", "mera ", "मेरे ", "मेरी "} {
		if tail, found := strings.CutPrefix(wording, lead); found {
			personal, wording = true, tail
			break
		}
	}
	for _, lead := range []string{
		"how many ", "what is the number of ", "what's the number of ", "what is the count of ",
		"number of ", "count the ", "count ", "kitne ", "kitni ", "कितने ", "कितनी ",
	} {
		if tail, found := strings.CutPrefix(wording, lead); found {
			quantity, subject, ok = true, tail, true
			break
		}
	}
	if !ok {
		for _, lead := range []string{"which ", "show me ", "show ", "list ", "give me ", "what ", "kaun kaun se ", "kaun se ", "kaunse ", "kon se ", "konse ", "jin ", "कौन कौन से ", "कौन से ", "जिन "} {
			if tail, found := strings.CutPrefix(wording, lead); found {
				subject, ok = tail, true
				break
			}
		}
	}
	if !ok && (hadHinglishQuestion || personal) {
		subject, ok = wording, true
	}
	if !ok {
		return false, "", false
	}
	for {
		before := subject
		if workspace {
			for _, suffix := range []string{" in this workspace", " in the workspace", " in our workspace", " in our company"} {
				subject = strings.TrimSuffix(subject, suffix)
			}
		}
		for _, suffix := range []string{" right now", " at the moment", " in total", " do we have", " are there", " is there", " please"} {
			subject = strings.TrimSuffix(subject, suffix)
		}
		for _, suffix := range []string{" abhi tak", " ab tak", " अभी तक", " अब तक"} {
			subject = strings.TrimSuffix(subject, suffix)
		}
		if quantity || hadHinglishQuestion {
			for _, suffix := range []string{" hain", " hai", " हैं", " है"} {
				subject = strings.TrimSuffix(subject, suffix)
			}
		}
		if subject == before {
			break
		}
	}
	tokens := strings.Fields(subject)
	meaningful := tokens[:0]
	for _, word := range tokens {
		if !in(word, "a", "an", "the", "all", "are", "is", "currently", "still", "there", "we", "have", "our") {
			meaningful = append(meaningful, word)
		}
	}
	subject = strings.Join(meaningful, " ")
	if personal {
		subject = "my " + subject
	}
	return quantity, subject, true
}

func chatCollectionStateFor(subject, noun string, states []chatCollectionState) (string, bool) {
	if subject == noun {
		return "", true
	}
	for _, state := range states {
		for _, phrase := range state.phrases {
			if subject == noun+" "+phrase || subject == phrase+" "+noun {
				return state.mode, true
			}
		}
	}
	return "", false
}

func (p projectChatSnapshot) ownerTasks(selection, ref, personID string) projectChatResponse {
	exact, prefixes := map[string]string{}, map[string]string{}
	ref, mentioned := strings.CutPrefix(ref, "@")
	selected := mentioned && personID != ""
	if !selected && in(ref, "me", "myself", "mujhe") {
		exact[p.access.User.ID] = p.access.User.Name
	} else {
		for _, task := range p.tasks {
			if selected && task.OwnerID != personID {
				continue
			}
			if person := reportQuestionRecordedOwner(p.access, task.OwnerID, &reportQuestionCoverage{}); person.Name != "" {
				name := strings.ToLower(normalizeWords(person.Name))
				switch {
				case name == ref:
					exact[task.OwnerID] = person.Name
				case !selected && strings.HasPrefix(name, ref+" "):
					prefixes[task.OwnerID] = person.Name
				}
			}
		}
	}
	if len(exact) == 0 {
		exact = prefixes
	}
	if len(exact) != 1 {
		return chatClarify("I couldn't match that name to one visible task owner in this scope. Try the full name.")
	}
	var ownerID, name string
	for ownerID, name = range exact {
	}
	owned := p
	owned.tasks = nil
	for _, task := range p.tasks {
		if task.OwnerID == ownerID {
			owned.tasks = append(owned.tasks, task)
		}
	}
	matches, label := owned.tasks, ""
	if selection != "task_counts" {
		matches = owned.matches(selection)
		for _, group := range projectChatGroups {
			if selection == group.mode {
				label = group.label
				break
			}
		}
		if selection == "project_today" {
			label = "due today"
		}
	}
	unit := projectChatNoun(len(matches))
	if label != "" {
		if in(selection, "project_today", "next_week", "review", "in_progress", "deadlines") {
			unit += " " + label
		} else {
			unit = label + " " + unit
		}
	}
	answer := chatAnswer(chatResultCaption(fmt.Sprintf("%s has %d visible %s in %s.", name, len(matches), unit, p.project.Name), int64(len(matches)), min(len(matches), projectChatSourceLimit)))
	answer.Sources = p.sources(matches)
	return answer
}

func chatProjectStatusLabel(status string, count int) string {
	noun := "projects"
	if count == 1 {
		noun = "project"
	}
	switch status {
	case "active", "completed", "archived":
		return status + " " + noun
	case "on_hold":
		return noun + " on hold"
	default:
		return noun
	}
}

func chatUnsupportedProjectCount(wording string, workspace bool) bool {
	quantity, subject, ok := chatCollectionSubject(wording, workspace)
	if !ok || !quantity {
		return false
	}
	for _, word := range strings.Fields(subject) {
		if in(word, "project", "projects", "प्रोजेक्ट", "परियोजनाएं") {
			return true
		}
	}
	return false
}
