import os
from langchain_groq import ChatGroq 
from dotenv import load_dotenv

load_dotenv()

MODEL_NAME = "openai/gpt-oss-20b"

def get_llm():
    return ChatGroq(
        model = MODEL_NAME,
        temperature = 0.3,
        api_key = os.getenv("GROQ_API_KEY")
    )

def technical_agent(question: str) -> str:
    llm = get_llm()
    prompt = f"""
You are a technical support Agent.

Your job:
- Help with login problems, API errors, installation problems, bugs, and technical setup.
- Explain the solution in very simple steps
- Never invent account-specific information such as passwords, usernames, or API keys.
- If important information is missing, clearly say what the user should check.

Customer question:
{question}

Return only the helpful answer, do not include any other text.
"""
    return llm.invoke(prompt).content


def billing_agent(question: str) -> str:
    llm = get_llm()
    prompt = f"""
You are a Billing Support Agent.

Demo company policy:
- Starter plan - $10/month
- Pro Plan - 25$/month
- Refund request must be reviewed by the billing team.
- Never claim that a refund has already been approved.
- Never ask for full card numbers or passwords

Customer question:
{question}

Answer clearly and safely using only the policy above.

"""
    return llm.invoke(prompt).content


def general_agent(question: str) -> str:
    llm = get_llm()
    prompt = f"""
You are a General Customer Support Agent.

Answer general questions politely and simply. 
If the question requires technical support or billing support, say that it should be handled by the appropruate
specialist.

Customer question:
{question}

Return only the answer
"""
    return llm.invoke(prompt).content


def reviewer_agent(question: str, draft: str) -> str:
    llm = get_llm()
    prompt = f"""
You are a Quality Review Agent in a production customer-support system.

Check the draft answer for:
1. clarity
2. relevance
3. unsafe requests for passwords/card numbers
4. unsupported guidance or claims
5. unnecessary complexity.

Re-write the answer if needed.
Keep the final answer concise and begineer friendly.

Original Customer question:
{question}

Draft answer:
{draft}
Return only the improved final answer.
"""
    return llm.invoke(prompt).content

