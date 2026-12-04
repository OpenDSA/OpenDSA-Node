import CourseForm from "../components/CourseForm";

function CreateCourse()
{
    return (
        <div className="textbook-page">
            <h1>New Course Offering</h1>

            <CourseForm/>
        </div>
    );
}

export default CreateCourse