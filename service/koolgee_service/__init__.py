"""The Gee service: accounts, usage limits and the AI providers behind koolGee's "Ask Gee".

koolGee (the app on a learner's computer) never holds an AI key. It signs the learner in
here, and this service calls Anthropic, OpenAI or Gemini with the owner's keys, prices
every call and refuses new ones once the learner's weekly or monthly allowance is used.
"""

__version__ = "0.1.0"
